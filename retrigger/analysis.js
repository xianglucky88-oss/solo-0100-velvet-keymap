import {readPcm16Wav} from './wav.js';
import {quantizeFloat16} from './audition.js';

export function verifyPcm16WavMatchesMix(bytes, mix) {
  const wav = readPcm16Wav(bytes);
  const problems = [];
  if (wav.rate !== mix.rate) problems.push(`rate ${wav.rate} != ${mix.rate}`);
  if (wav.channels !== 2) problems.push(`channels ${wav.channels} != 2`);
  if (wav.frames !== mix.left.length) problems.push(`frames ${wav.frames} != ${mix.left.length}`);
  let mismatches = 0;
  let maxCodeDifference = 0;
  for (let f = 0; f < Math.min(wav.frames, mix.left.length); f += 1) {
    for (let c = 0; c < 2; c += 1) {
      const expected = quantizeFloat16(c === 0 ? mix.left[f] : mix.right[f]);
      const actual = wav.samples[c][f];
      if (actual !== expected) {
        mismatches += 1;
        maxCodeDifference = Math.max(maxCodeDifference, Math.abs(actual - expected));
        if (mismatches <= 5) problems.push(`frame ${f} ch ${c}: WAV=${actual} expected=${expected}`);
      }
    }
  }
  const dataLength = bytes.byteLength - 44;
  return {
    ok: problems.length === 0 && mismatches === 0,
    rate: wav.rate,
    channels: wav.channels,
    frames: wav.frames,
    dataLength,
    expectedDataLength: wav.frames * 4,
    mismatches,
    maxCodeDifference,
    problems
  };
}

function toNumberChannel(channel) {
  if (channel instanceof Int16Array) return Float64Array.from(channel, x => x);
  if (channel instanceof Float64Array) return channel;
  return Float64Array.from(channel, x => Number(x));
}

// Normalized cross-correlation around an expected alignment.  A correct
// fragment placement should have its peak at the actual retrigger frame.
export function correlationPeak(signalChannel, templateChannel, expectedOffset, radius = 64) {
  const signal = toNumberChannel(signalChannel);
  const template = toNumberChannel(templateChannel);
  const tNorm = Math.sqrt(template.reduce((s, x) => s + x * x, 0));
  if (tNorm === 0) throw new Error('相关模板为空');
  const lo = Math.max(0, expectedOffset - radius);
  const hi = Math.min(signal.length - template.length, expectedOffset + radius);
  let best = {offset: expectedOffset, score: -Infinity};
  for (let a = lo; a <= hi; a += 1) {
    let dot = 0;
    let sNorm = 0;
    for (let j = 0; j < template.length; j += 1) {
      const x = signal[a + j];
      dot += x * template[j];
      sNorm += x * x;
    }
    const score = dot / (Math.sqrt(sNorm) * tNorm || 1);
    if (score > best.score) best = {offset: a, score};
  }
  return {...best, expectedOffset, delta: best.offset - expectedOffset};
}

export function rms(channel, start = 0, end = channel.length) {
  let sum = 0;
  let count = 0;
  for (let i = start; i < end && i < channel.length; i += 1) {
    const x = channel[i];
    sum += x * x;
    count += 1;
  }
  return Math.sqrt(sum / Math.max(1, count));
}

export function peak(channel, start = 0, end = channel.length) {
  let p = 0;
  for (let i = start; i < end && i < channel.length; i += 1) p = Math.max(p, Math.abs(channel[i]));
  return p;
}
