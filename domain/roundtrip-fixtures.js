// 题目指定的两段验收录音夹具（纯数据生成，Node 检查与浏览器交付页共用，
// 保证“同一方案”下的来料一致）：
// 两段均为 8000 Hz、256 帧单声道 PCM16、根音 60；smpl 各含两个类型 1、
// ID 不重复的候选：ID1 [1,41]、ID2 [1,49]；并插入一个奇长度未知块及对齐
// 字节，验证解析容忍度。

export const CANONICAL_RATE = 8000;
export const CANONICAL_FRAMES = 256;
export const CANONICAL_ROOT = 60;
export const CANONICAL_LOOPS = [
  {id: 1, first: 1, last: 41},
  {id: 2, first: 1, last: 49},
];

export function canonicalSampleArray(seed) {
  const pcm = new Int16Array(CANONICAL_FRAMES);
  for (let i = 0; i < CANONICAL_FRAMES; i += 1) {
    let value = 2600 * Math.sin(i * 0.31 + seed * 1.7)
      + 1400 * Math.sin(i * 0.097 + seed * 0.6);
    if (i >= 50) value += 5200 * Math.sin(i * 0.043 + seed); // 末候选之后的尾音特征
    if (i === 200) value = 24000; // 尾音定位标记
    if (i === 201) value = -22000;
    pcm[i] = Math.max(-32768, Math.min(32767, Math.round(value)));
  }
  return pcm;
}

function writeFourcc(view, offset, text) {
  for (let i = 0; i < 4; i += 1) view.setUint8(offset + i, text.charCodeAt(i));
}

// 通用最小 WAV 写出器：fmt + 可选未知块（含奇数对齐）+ smpl + data。
export function buildFixtureWav({rate = CANONICAL_RATE, pcm, root = CANONICAL_ROOT, loops = CANONICAL_LOOPS, includeJunk = true}) {
  const dataLength = pcm.length * 2;
  const junkBody = includeJunk ? new Uint8Array([0x4a, 0x55, 0x4e, 0x4b, 0x07]) : null; // 'JUNK' 负载 5 字节（奇数）
  const junkChunkSize = junkBody ? 8 + junkBody.length + (junkBody.length & 1) : 0;
  const smplBodySize = 36 + 24 * loops.length;
  const smplChunkSize = 8 + smplBodySize;
  const dataChunkSize = 8 + dataLength;
  const total = 12 + 24 + junkChunkSize + smplChunkSize + dataChunkSize;
  const buffer = new ArrayBuffer(total);
  const view = new DataView(buffer);
  writeFourcc(view, 0, 'RIFF');
  view.setUint32(4, total - 8, true);
  writeFourcc(view, 8, 'WAVE');

  let offset = 12;
  writeFourcc(view, offset, 'fmt ');
  view.setUint32(offset + 4, 16, true);
  view.setUint16(offset + 8, 1, true);
  view.setUint16(offset + 10, 1, true);
  view.setUint32(offset + 12, rate, true);
  view.setUint32(offset + 16, rate * 2, true);
  view.setUint16(offset + 20, 2, true);
  view.setUint16(offset + 22, 16, true);
  offset += 24;

  if (junkBody) {
    writeFourcc(view, offset, 'JUNK');
    view.setUint32(offset + 4, junkBody.length, true);
    for (let i = 0; i < junkBody.length; i += 1) view.setUint8(offset + 8 + i, junkBody[i]);
    if (junkBody.length & 1) view.setUint8(offset + 8 + junkBody.length, 0); // 对齐字节
    offset += junkChunkSize;
  }

  writeFourcc(view, offset, 'smpl');
  view.setUint32(offset + 4, smplBodySize, true);
  const smpl = offset + 8;
  view.setUint32(smpl + 0, 0, true);          // manufacturer
  view.setUint32(smpl + 4, 0, true);          // product
  view.setUint32(smpl + 8, Math.round(1e9 / rate), true); // samplePeriod(ns)
  view.setUint32(smpl + 12, root, true);      // MIDIUnityNote（根音）
  view.setUint32(smpl + 16, 0, true);         // MIDIPitchFraction
  view.setUint32(smpl + 20, 0, true);         // SMPTEFormat
  view.setUint32(smpl + 24, 0, true);         // SMPTEOffset
  view.setUint32(smpl + 28, loops.length, true);
  view.setUint32(smpl + 32, 0, true);         // samplerData
  loops.forEach((loop, k) => {
    const base = smpl + 36 + k * 24;
    view.setUint32(base + 0, loop.id, true);
    view.setUint32(base + 4, loop.type ?? 1, true);
    view.setUint32(base + 8, loop.first, true);
    view.setUint32(base + 12, loop.last, true);
    view.setUint32(base + 16, 0, true);       // fraction
    view.setUint32(base + 20, 0, true);       // playCount=0 无限
  });
  offset += smplChunkSize;

  writeFourcc(view, offset, 'data');
  view.setUint32(offset + 4, dataLength, true);
  const dataStart = offset + 8;
  for (let i = 0; i < pcm.length; i += 1) view.setInt16(dataStart + i * 2, pcm[i], true);
  return new Uint8Array(buffer);
}

export function buildCanonicalFixtures() {
  const pcmA = canonicalSampleArray(11);
  const pcmB = canonicalSampleArray(29);
  return {
    A: {id: 'A', pcm: pcmA, bytes: buildFixtureWav({pcm: pcmA, root: CANONICAL_ROOT})},
    B: {id: 'B', pcm: pcmB, bytes: buildFixtureWav({pcm: pcmB, root: CANONICAL_ROOT})},
  };
}

// 题目工单：A 在 0 ms、B 在 2 ms 起音，各按住 10 ms，两位复音、释音充足；
// 约束为 B 的剪辑点相对 A 的有向帧差 >= threshold（32 -> 只签 (1,2)；
// 41 -> 无解冲突）。
export function canonicalWorkOrder(threshold = 32, options = {}) {
  const {rate = CANONICAL_RATE, maximum = 2, release = 1200} = options;
  return {
    version: 1,
    rate,
    maximum,
    envelope: {attack: 0, decay: 0, sustain: 1, release},
    recordings: [
      {id: 'A', file: 'fixtures/A.wav'},
      {id: 'B', file: 'fixtures/B.wav'},
    ],
    parts: [
      {id: 'keyA', recording: 'A', at: 0, length: 10, key: CANONICAL_ROOT, velocity: 127},
      {id: 'keyB', recording: 'B', at: 2, length: 10, key: CANONICAL_ROOT, velocity: 127},
    ],
    constraints: [
      {kind: 'frameDiff', from: 'keyA', to: 'keyB', op: 'gte', frames: threshold},
    ],
  };
}

// 单键单候选探针工单（forced 跳过联选），用于回读每条 cue 与尾音。
export function canonicalSoloWorkOrder(recordingId, candId, options = {}) {
  const {at = 0, length = 10, rate = CANONICAL_RATE, release = 1200} = options;
  return {
    version: 1,
    rate,
    maximum: 1,
    envelope: {attack: 0, decay: 0, sustain: 1, release},
    recordings: [{id: recordingId, file: `fixtures/${recordingId}.wav`}],
    parts: [{id: `solo${recordingId}`, recording: recordingId, at, length, key: CANONICAL_ROOT, velocity: 127}],
    constraints: [],
    selection: {forced: {[recordingId]: candId}},
  };
}
