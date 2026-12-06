// 带标准 RIFF cue 块的单声道 PCM16 WAV 编码。
// cue 的 dwSampleOffset 是相对 data 块负载起点的帧号；dwPosition 为对应字节
// 偏移（= 帧号 × blockAlign）。同一帧允许写多个 cue 点，不去重。

function signedPcm16(x) {
  if (!Number.isFinite(x)) return 0;
  const clamped = Math.max(-1, Math.min(1, x));
  // 以 32768 为量化满幅：归一化值 v/32768 可精确往返到原始 Int16。
  let q = Math.round(clamped * 32768);
  if (q > 32767) q = 32767;
  if (q < -32768) q = -32768;
  return q;
}

function writeFourcc(view, offset, text) {
  for (let i = 0; i < 4; i += 1) view.setUint8(offset + i, text.charCodeAt(i));
}

export function encodeCuedWave({samples, rate, cues = []}) {
  if (!Array.isArray(samples) && !(samples instanceof Float32Array) && !(samples instanceof Float64Array)) {
    throw new Error('cue WAV 须提供采样帧序列');
  }
  const frames = samples.length;
  const channels = 1;
  const bitsPerSample = 16;
  const blockAlign = channels * (bitsPerSample / 8); // 2
  const byteRate = rate * blockAlign;
  const dataLength = frames * blockAlign;
  const cueCount = cues.length;
  const cueBodySize = 4 + 24 * cueCount; // numCuePoints + 每点 24 字节
  // fmt(8+16) + cue(8+cueBody) + data(8+data)；各体长度均为偶数，无对齐填充。
  const buffer = new ArrayBuffer(12 + 24 + (8 + cueBodySize) + (8 + dataLength));
  const view = new DataView(buffer);

  writeFourcc(view, 0, 'RIFF');
  view.setUint32(4, 36 + cueBodySize + dataLength, true);
  writeFourcc(view, 8, 'WAVE');

  writeFourcc(view, 12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, channels, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);

  const cueChunkOffset = 36;
  writeFourcc(view, cueChunkOffset, 'cue ');
  view.setUint32(cueChunkOffset + 4, cueBodySize, true);
  view.setUint32(cueChunkOffset + 8, cueCount, true);
  cues.forEach((cue, index) => {
    const frame = Number.isInteger(cue.frame) ? cue.frame : Math.round(cue.frame);
    if (frame < 0 || frame > frames) throw new Error(`cue 帧 ${frame} 超出 ${frames} 帧 data`);
    const base = cueChunkOffset + 12 + index * 24;
    const id = Number.isInteger(cue.id) && cue.id > 0 ? cue.id : index + 1;
    view.setUint32(base + 0, id, true);                 // dwID
    view.setUint32(base + 4, frame * blockAlign, true); // dwPosition（data 内字节偏移）
    writeFourcc(view, base + 8, 'data');                // fccChunk
    view.setUint32(base + 12, 0, true);                 // dwChunkStart
    view.setUint32(base + 16, 0, true);                // dwBlockStart
    view.setUint32(base + 20, frame, true);            // dwSampleOffset（帧号）
  });

  const dataChunkOffset = cueChunkOffset + 8 + cueBodySize;
  writeFourcc(view, dataChunkOffset, 'data');
  view.setUint32(dataChunkOffset + 4, dataLength, true);
  const dataStart = dataChunkOffset + 8;
  for (let i = 0; i < frames; i += 1) {
    view.setInt16(dataStart + i * 2, signedPcm16(samples[i]), true);
  }
  return new Uint8Array(buffer);
}
