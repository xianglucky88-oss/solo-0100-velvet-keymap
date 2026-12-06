// RIFF/WAVE 来料解析：单声道 PCM16 + smpl 采样器块（类型 1 往返候选）。
// 设计要点：
// - 遍历全部 chunk，容忍未知块与奇数字节的对齐填充；
// - 任何块长度/格式/候选无效都抛出 WavMaterialError，由目录在提交前拦截，
//   因此“保留已载样本”由 catalog.load 的先解析后提交保证；
// - 帧号一律相对 data 块负载起点（与 cue 的 dwSampleOffset 同一坐标系）。

export class WavMaterialError extends Error {
  constructor(message, code = 'WAV_INVALID') {
    super(message);
    this.name = 'WavMaterialError';
    this.code = code;
  }
}

const FOURCC_PCM_SUBTYPE = new Uint8Array([0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x10, 0x00, 0x80, 0x00, 0x00, 0xaa, 0x00, 0x38, 0x9b, 0x71]);

function asDataView(bytes) {
  if (bytes instanceof DataView) return bytes;
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  return new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
}

function fourcc(view, offset) {
  return String.fromCharCode(view.getUint8(offset), view.getUint8(offset + 1), view.getUint8(offset + 2), view.getUint8(offset + 3));
}

function sameGuid(view, offset) {
  for (let i = 0; i < 16; i += 1) if (view.getUint8(offset + i) !== FOURCC_PCM_SUBTYPE[i]) return false;
  return true;
}

// 解析整个 RIFF 容器，返回 chunk 列表与 fmt/data/smpl 的结构化信息。
export function parseWav(bytes) {
  const view = asDataView(bytes);
  const len = view.byteLength;
  if (len < 12 || fourcc(view, 0) !== 'RIFF' || fourcc(view, 8) !== 'WAVE') {
    throw new WavMaterialError('不是有效的 RIFF/WAVE 文件');
  }
  const riffSize = view.getUint32(4, true);
  if (riffSize + 8 > len && riffSize !== 0xffffffff) {
    throw new WavMaterialError('RIFF 长度字段越界');
  }
  const chunks = [];
  let offset = 12;
  while (offset + 8 <= len) {
    const id = fourcc(view, offset);
    const size = view.getUint32(offset + 4, true);
    const dataStart = offset + 8;
    if (dataStart + size > len) {
      throw new WavMaterialError(`块 ${id} 声明长度 ${size} 超出文件`);
    }
    chunks.push({id, size, dataStart});
    // RIFF 块按字对齐：奇数长度后有一个对齐字节。
    offset = dataStart + size + (size & 1);
  }
  const fmtChunk = chunks.find((chunk) => chunk.id === 'fmt ');
  const dataChunk = chunks.find((chunk) => chunk.id === 'data');
  const smplChunk = chunks.find((chunk) => chunk.id === 'smpl');
  if (!fmtChunk) throw new WavMaterialError('缺少 fmt 块');
  if (!dataChunk) throw new WavMaterialError('缺少 data 块');

  const fmt = parseFmt(view, fmtChunk);
  const data = parseData(view, fmt, dataChunk);
  const smpl = smplChunk ? parseSmpl(view, smplChunk) : null;
  return {riffSize, chunks, fmt, data, smpl};
}

function parseFmt(view, chunk) {
  const {dataStart, size} = chunk;
  if (size < 16) throw new WavMaterialError('fmt 块长度不足 16 字节');
  const formatTag = view.getUint16(dataStart, true);
  const channels = view.getUint16(dataStart + 2, true);
  const rate = view.getUint32(dataStart + 4, true);
  const bytesPerSecond = view.getUint32(dataStart + 8, true);
  const blockAlign = view.getUint16(dataStart + 12, true);
  const bitsPerSample = view.getUint16(dataStart + 14, true);
  let pcm = formatTag === 1;
  if (formatTag === 0xfffe && size >= 40) {
    pcm = sameGuid(view, dataStart + 24);
  }
  if (!pcm) throw new WavMaterialError(`仅支持 PCM16 来料（格式标记 ${formatTag}）`);
  if (channels !== 1) throw new WavMaterialError(`往返剪辑来料须为单声道（实际 ${channels} 声道）`);
  if (bitsPerSample !== 16) throw new WavMaterialError(`来料须为 16 位 PCM（实际 ${bitsPerSample} 位）`);
  if (blockAlign !== 2) throw new WavMaterialError('单声道 PCM16 的 blockAlign 须为 2');
  if (!Number.isInteger(rate) || rate < 8000 || rate > 192000) throw new WavMaterialError('采样率超出允许范围');
  return {formatTag, channels, rate, bytesPerSecond, blockAlign, bitsPerSample};
}

function parseData(view, fmt, chunk) {
  const {dataStart, size} = chunk;
  if (size % fmt.blockAlign !== 0) throw new WavMaterialError('data 块长度与帧对齐不符');
  const frames = size / fmt.blockAlign;
  if (frames < 3) throw new WavMaterialError('data 块帧数过少');
  const pcm16 = new Int16Array(frames);
  for (let i = 0; i < frames; i += 1) pcm16[i] = view.getInt16(dataStart + i * 2, true);
  return {offset: dataStart, size, frames, pcm16};
}

function parseSmpl(view, chunk) {
  const {dataStart, size} = chunk;
  if (size < 36) throw new WavMaterialError('smpl 块头长度不足 36 字节');
  const root = view.getUint32(dataStart + 12, true); // MIDIUnityNote
  const numLoops = view.getUint32(dataStart + 28, true);
  const recordsBytes = 24 * numLoops;
  if (!Number.isInteger(numLoops) || 36 + recordsBytes > size) {
    throw new WavMaterialError('smpl 循环记录长度与块长度不符');
  }
  const loops = [];
  for (let k = 0; k < numLoops; k += 1) {
    const base = dataStart + 36 + k * 24;
    loops.push({
      id: view.getUint32(base, true),
      type: view.getUint32(base + 4, true),
      first: view.getUint32(base + 8, true),
      last: view.getUint32(base + 12, true),
      fraction: view.getUint32(base + 16, true),
      playCount: view.getUint32(base + 20, true),
    });
  }
  return {root, numLoops, loops};
}

// 校验类型 1（交替/往返）候选：1–4 个、ID 不重复、整数首尾帧包含且不同、
// 末点之后至少还有一帧尾音。返回按 ID 升序的候选数组。
export function extractRoundtripCandidates(smpl, frameCount) {
  if (!smpl) return [];
  const candidates = smpl.loops.filter((loop) => loop.type === 1).map((loop) => ({
    id: loop.id,
    first: loop.first,
    last: loop.last,
  }));
  if (candidates.length === 0) return [];
  if (candidates.length < 1 || candidates.length > 4) {
    throw new WavMaterialError(`类型 1 往返候选须为 1 至 4 个（实际 ${candidates.length}）`);
  }
  const ids = new Set();
  for (const cand of candidates) {
    if (!Number.isInteger(cand.id) || cand.id < 1 || cand.id > 0xffffffff) {
      throw new WavMaterialError('候选 ID 须为正整数');
    }
    if (ids.has(cand.id)) throw new WavMaterialError(`往返候选 ID 重复：${cand.id}`);
    ids.add(cand.id);
    if (!Number.isInteger(cand.first) || !Number.isInteger(cand.last)) {
      throw new WavMaterialError(`候选 ${cand.id} 首末帧须为整数`);
    }
    if (cand.first < 0 || cand.last <= cand.first) {
      throw new WavMaterialError(`候选 ${cand.id} 的首末帧须包含且不同（[${cand.first},${cand.last}]）`);
    }
    if (cand.last >= frameCount) {
      throw new WavMaterialError(`候选 ${cand.id} 末帧 ${cand.last} 超出 ${frameCount} 帧 data`);
    }
    if (cand.last + 1 >= frameCount) {
      throw new WavMaterialError(`候选 ${cand.id} 末点 ${cand.last} 后缺少尾音帧`);
    }
  }
  return candidates.sort((a, b) => a.id - b.id);
}

// 从 WAV 字节构造一个可渲染录音。任何无效输入直接抛错，不产生半成品。
export function loadWavRecording(bytes, {id} = {}) {
  const wav = parseWav(bytes);
  const roundtrips = extractRoundtripCandidates(wav.smpl, wav.data.frames);
  const forward = wav.smpl
    ? wav.smpl.loops.filter((loop) => loop.type === 0).map((loop) => ({first: loop.first, last: loop.last}))[0] ?? null
    : null;
  const pcm = Float32Array.from(wav.data.pcm16, (n) => n / 32768);
  return {
    id: id ?? `wav-${wav.fmt.rate}`,
    rate: wav.fmt.rate,
    root: Number.isInteger(wav.smpl?.root) ? wav.smpl.root : 60,
    frames: wav.data.frames,
    dataOffset: wav.data.offset,
    pcm16: wav.data.pcm16,
    pcm,
    roundtrips,
    forward,
    hasSmpl: Boolean(wav.smpl),
  };
}

// 事务式采样目录：load 成功才提交；失败时目录中已载样本原样保留。
export function createRecordingCatalog() {
  const recordings = new Map();
  const failures = [];
  return {
    get size() { return recordings.size; },
    get(id) { return recordings.get(id) ?? null; },
    list() { return [...recordings.values()]; },
    failures,
    load(id, bytes) {
      const previous = recordings.get(id) ?? null;
      try {
        const recording = loadWavRecording(bytes, {id});
        recordings.set(id, recording);
        return {ok: true, recording, replaced: Boolean(previous)};
      } catch (error) {
        failures.push({id, message: error.message, code: error.code ?? 'WAV_INVALID', at: Date.now()});
        // 关键：解析/校验失败时不覆盖、不清空任何已载样本。
        if (previous) recordings.set(id, previous);
        return {ok: false, error};
      }
    },
    loadOrThrow(id, bytes) {
      const result = this.load(id, bytes);
      if (!result.ok) throw result.error;
      return result.recording;
    },
  };
}
