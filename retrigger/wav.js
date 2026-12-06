import {writeFile} from 'node:fs/promises';

function signed16(n) {
  const x = Math.max(-1, Math.min(1, Number(n)));
  return Math.round(x * (x < 0 ? 32768 : 32767));
}

// Float32/Float64 stereo or mono channel arrays -> PCM16 WAV bytes.
export function encodePcm16Wav({rate, left, right}) {
  const channels = right ? 2 : 1;
  const length = Math.max(left.length, right?.length ?? 0);
  const dataLength = length * channels * 2;
  const buffer = new ArrayBuffer(44 + dataLength);
  const view = new DataView(buffer);
  const text = (offset, s) => [...s].forEach((ch, i) => view.setUint8(offset + i, ch.charCodeAt(0)));
  text(0, 'RIFF');
  view.setUint32(4, 36 + dataLength, true);
  text(8, 'WAVE');
  text(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * channels * 2, true);
  view.setUint16(32, channels * 2, true);
  view.setUint16(34, 16, true);
  text(36, 'data');
  view.setUint32(40, dataLength, true);
  let p = 44;
  for (let i = 0; i < length; i += 1) {
    view.setInt16(p, signed16(left[i] ?? 0), true); p += 2;
    if (right) { view.setInt16(p, signed16(right[i] ?? 0), true); p += 2; }
  }
  return new Uint8Array(buffer);
}

// Already-quantized integer channel arrays -> PCM16 WAV bytes without rescaling.
export function encodeInt16ChannelsWav({rate, channels}) {
  const count = channels.length;
  const frames = Math.max(...channels.map(a => a.length));
  const dataLength = frames * count * 2;
  const buffer = new ArrayBuffer(44 + dataLength);
  const view = new DataView(buffer);
  const text = (offset, s) => [...s].forEach((ch, i) => view.setUint8(offset + i, ch.charCodeAt(0)));
  text(0, 'RIFF'); view.setUint32(4, 36 + dataLength, true); text(8, 'WAVE');
  text(12, 'fmt '); view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); view.setUint16(22, count, true);
  view.setUint32(24, rate, true); view.setUint32(28, rate * count * 2, true);
  view.setUint16(32, count * 2, true); view.setUint16(34, 16, true);
  text(36, 'data'); view.setUint32(40, dataLength, true);
  let p = 44;
  for (let f = 0; f < frames; f += 1) {
    for (let c = 0; c < count; c += 1) {
      view.setInt16(p, channels[c][f] ?? 0, true);
      p += 2;
    }
  }
  return new Uint8Array(buffer);
}

export function readPcm16Wav(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const view = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  if (String.fromCharCode(...u8.subarray(0, 4)) !== 'RIFF' ||
      String.fromCharCode(...u8.subarray(8, 12)) !== 'WAVE') {
    throw new Error('不是 RIFF/WAVE 文件');
  }
  let offset = 12;
  let fmt = null;
  let dataOffset = null;
  let dataLength = null;
  while (offset + 8 <= u8.length) {
    const id = String.fromCharCode(...u8.subarray(offset, offset + 4));
    const size = view.getUint32(offset + 4, true);
    const body = offset + 8;
    if (id === 'fmt ') {
      fmt = {
        format: view.getUint16(body, true),
        channels: view.getUint16(body + 2, true),
        rate: view.getUint32(body + 4, true),
        blockAlign: view.getUint16(body + 12, true),
        bitsPerSample: view.getUint16(body + 14, true)
      };
    } else if (id === 'data') {
      dataOffset = body;
      dataLength = size;
    }
    offset = body + size + (size & 1);
  }
  if (!fmt || dataOffset === null) throw new Error('WAV 缺少 fmt/data 块');
  if (fmt.format !== 1 || fmt.bitsPerSample !== 16) {
    throw new Error(`本核对器只读取 PCM16，收到 format=${fmt.format} bits=${fmt.bitsPerSample}`);
  }
  const frameBytes = fmt.channels * 2;
  const frames = Math.floor(Math.min(dataLength ?? u8.length - dataOffset, u8.length - dataOffset) / frameBytes);
  const channels = Array.from({length: fmt.channels}, () => new Int16Array(frames));
  for (let f = 0; f < frames; f += 1) {
    for (let c = 0; c < fmt.channels; c += 1) {
      channels[c][f] = view.getInt16(dataOffset + f * frameBytes + c * 2, true);
    }
  }
  return {rate: fmt.rate, channels: fmt.channels, frames, samples: channels, dataOffset};
}

export async function writeWavFile(path, bytes) {
  await writeFile(path, bytes);
}

export function pcm16ToFloat(channel) {
  const out = new Float64Array(channel.length);
  for (let i = 0; i < channel.length; i += 1) out[i] = channel[i] / 32768;
  return out;
}

export function wavPeak(channel) {
  let peak = 0;
  for (const x of channel) peak = Math.max(peak, Math.abs(x));
  return peak;
}
