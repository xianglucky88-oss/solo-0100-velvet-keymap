const PCM_MIN = -32768;
const PCM_MAX = 32767;

// 单声道 PCM16 WAV，16 位小端、44 字节 RIFF 头。
export function encodeMonoWave({pcm, rate}) {
  const dataLength = pcm.length * 2;
  const buffer = new ArrayBuffer(44 + dataLength);
  const view = new DataView(buffer);
  const field = (offset, text) => [...text].forEach((ch, i) => view.setUint8(offset + i, ch.charCodeAt(0)));
  field(0, 'RIFF');
  view.setUint32(4, 36 + dataLength, true);
  field(8, 'WAVE');
  field(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // 单声道
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  field(36, 'data');
  view.setUint32(40, dataLength, true);
  for (let i = 0; i < pcm.length; i += 1) {
    const value = Math.max(PCM_MIN, Math.min(PCM_MAX, Math.trunc(pcm[i])));
    view.setInt16(44 + i * 2, value, true);
  }
  return new Uint8Array(buffer);
}

// 回读单声道 PCM16 WAV，返回整数样值与采样率；严格校验 RIFF 结构。
export function decodeMonoWave(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const text = (offset, length) => String.fromCharCode(...new Uint8Array(bytes.buffer, bytes.byteOffset + offset, length));
  if (bytes.length < 44 || text(0, 4) !== 'RIFF' || text(8, 4) !== 'WAVE' || text(12, 4) !== 'fmt ') {
    throw new Error('WAV 头无效');
  }
  if (view.getUint16(20, true) !== 1 || view.getUint16(22, true) !== 1 || view.getUint16(34, true) !== 16) {
    throw new Error('仅支持单声道 PCM16 WAV');
  }
  const rate = view.getUint32(24, true);
  let offset = 20 + view.getUint32(16, true);
  let dataLength = -1;
  while (offset + 8 <= bytes.length) {
    const id = text(offset, 4);
    const size = view.getUint32(offset + 4, true);
    if (id === 'data') {
      dataLength = size;
      offset += 8;
      break;
    }
    offset += 8 + size + (size % 2);
  }
  if (dataLength < 0 || offset + dataLength > bytes.length || dataLength % 2 !== 0) {
    throw new Error('WAV 数据块无效');
  }
  const pcm = new Array(dataLength / 2);
  for (let i = 0; i < pcm.length; i += 1) pcm[i] = view.getInt16(offset + i * 2, true);
  return {pcm, rate};
}
