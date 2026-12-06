// Deterministic synthetic string-like signals used to manufacture the
// retrigger incoming material and the audition stems.

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a += 0x6D2B79F5;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function clampInt16(x) {
  return Math.max(-32768, Math.min(32767, Math.round(x)));
}

export function quantizeStereo(left, right) {
  return [
    Int16Array.from(left, clampInt16),
    Int16Array.from(right ?? left, clampInt16)
  ];
}

// A decaying inharmonic plucked/string tail.  The seeded extra pulses make
// alignment offsets distinguishable instead of relying only on a periodic tone.
export function makeOldTail(frames, {rate = 16000, seed = 7, brightness = 1} = {}) {
  const rand = mulberry32(seed);
  const left = new Float64Array(frames);
  const right = new Float64Array(frames);
  const pulses = [];
  for (let p = 0; p < 7; p += 1) pulses.push({
    at: Math.floor(rand() * frames * 0.72),
    amp: 0.18 + rand() * 0.22,
    width: 2 + Math.floor(rand() * 5)
  });
  const freqs = [196.0, 392.1, 587.7, 881.0, 1174.7];
  const phasesL = freqs.map((_, i) => rand() * Math.PI * 2 + i * 0.31);
  const phasesR = freqs.map((_, i) => rand() * Math.PI * 2 + i * 0.47);
  for (let i = 0; i < frames; i += 1) {
    const t = i / rate;
    const attack = Math.min(1, i / 10);
    const decay = Math.exp(-t / (0.42 + 0.05 * (seed % 5)));
    let l = 0;
    let r = 0;
    for (let k = 0; k < freqs.length; k += 1) {
      const amp = [0.62, 0.30, 0.18 * brightness, 0.10 * brightness, 0.055 * brightness][k];
      const detune = 1 + (k % 2 ? 0.0017 : -0.0011);
      l += amp * Math.sin(2 * Math.PI * freqs[k] * detune * t + phasesL[k]);
      r += amp * (0.92 + 0.08 * k) * Math.sin(2 * Math.PI * freqs[k] * (1 + (k % 2 ? -0.0013 : 0.0019)) * t + phasesR[k]);
    }
    let pulse = 0;
    for (const p of pulses) {
      const d = i - p.at;
      if (d >= 0 && d < p.width * 8) pulse += p.amp * Math.exp(-(d * d) / (2 * p.width * p.width));
    }
    const env = attack * decay;
    left[i] = 21000 * env * (l + pulse * Math.sin(i * 1.7));
    right[i] = 20500 * env * (r + pulse * Math.cos(i * 1.31));
  }
  return quantizeStereo(left, right);
}

// The wanted new strike fragment.  Its first frame has strong channel-specific
// values so an alignment/gain ambiguity has an obvious first difference.
export function makeNewFragment(frames, {rate = 16000, seed = 11} = {}) {
  const rand = mulberry32(seed);
  const left = new Float64Array(frames);
  const right = new Float64Array(frames);
  const freqs = [261.63, 523.25, 784.0, 1046.5, 1568.0];
  const phase = [rand() * 6, rand() * 6, rand() * 6, rand() * 6, rand() * 6];
  for (let i = 0; i < frames; i += 1) {
    const t = i / rate;
    const attack = Math.min(1, i / 5);
    const decay = Math.exp(-t / 0.22);
    let l = 0;
    let r = 0;
    for (let k = 0; k < freqs.length; k += 1) {
      const amp = [0.72, 0.42, 0.25, 0.16, 0.08][k];
      l += amp * Math.sin(2 * Math.PI * freqs[k] * t + phase[k]);
      r += amp * 0.9 * Math.sin(2 * Math.PI * freqs[k] * (1 + 0.002 * (k + 1)) * t + phase[k] + 0.8);
    }
    const click = Math.exp(-i / 18) * Math.sin(i * 2.3);
    left[i] = 24000 * attack * decay * l + 5000 * click;
    right[i] = 22500 * attack * decay * r - 4200 * click;
  }
  const q = quantizeStereo(left, right);
  q[0][0] = 14000;
  q[1][0] = -9000;
  return q;
}

// Simple non-tonal marker stem used to make eviction audibly/statistically
// checkable in the WAV verification.
export function makeMarkerTail(frames, {seed = 3, rate = 16000, tone = 196} = {}) {
  const rand = mulberry32(seed);
  const left = new Float64Array(frames);
  const right = new Float64Array(frames);
  const marks = Array.from({length: 5}, (_, i) => 40 + i * Math.floor(frames / 6) + Math.floor(rand() * 20));
  for (let i = 0; i < frames; i += 1) {
    const t = i / rate;
    const env = Math.min(1, i / 8) * Math.exp(-t / 0.7);
    const toneL = Math.sin(2 * Math.PI * tone * t) + 0.35 * Math.sin(2 * Math.PI * tone * 2.01 * t);
    const toneR = Math.sin(2 * Math.PI * tone * 1.003 * t + 0.7) + 0.3 * Math.sin(2 * Math.PI * tone * 3 * t);
    let mark = 0;
    for (const m of marks) {
      const d = i - m;
      if (d >= 0 && d < 24) mark += Math.exp(-d / 5) * (d % 2 ? 1 : -1);
    }
    left[i] = 15000 * env * toneL + 5000 * mark;
    right[i] = 14500 * env * toneR + 4500 * mark * Math.cos(i * 0.4);
  }
  return quantizeStereo(left, right);
}
