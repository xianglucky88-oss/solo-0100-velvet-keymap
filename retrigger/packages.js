import {makeOldTail, makeNewFragment, makeMarkerTail, clampInt16} from './signals.js';

export const RETRIGGER_RATE = 16000;
export const RESET_FRAMES = 1280;   // 80 ms, inclusive lower bound
export const SHORT_MAX_FRAMES = 4160; // 260 ms, inclusive upper bound

function stereoZeros(frames) {
  return [new Int16Array(frames), new Int16Array(frames)];
}

function putChannelPair(channels, c, index, values) {
  channels[c][index] = clampInt16(values);
}

function patternBlock(length, seed, amplitude = 9000) {
  // Even integer pattern: gain 1/2 has an exact integer witness target.
  const out = [new Int16Array(length), new Int16Array(length)];
  for (let j = 0; j < length; j += 1) {
    const a = Math.round(amplitude * Math.sin(j * 0.21 + seed * 0.01) +
      amplitude * 0.28 * Math.sin(j * 0.57 + seed));
    const b = Math.round(amplitude * 0.9 * Math.sin(j * 0.17 + seed * 0.03) +
      amplitude * 0.32 * Math.cos(j * 0.43 + seed));
    out[0][j] = 2 * a;
    out[1][j] = 2 * b;
  }
  return out;
}

// Happy path: one unique offset, rational gain 3/4, clean old-tail witness.
export function makeValidPackage() {
  const id = 'valid-retrigger';
  const frames = 5200;
  const offset = 120;
  const witness = {start: 240, end: 360};
  const segment = {start: 700, end: 3100};
  const control = makeOldTail(frames, {seed: 101, brightness: 1.1});
  const wanted = makeNewFragment(segment.end - segment.start, {seed: 202});
  const live = stereoZeros(frames);
  const gN = 3n;
  const gD = 4n;
  for (let t = 0; t < frames; t += 1) {
    const k = t + offset;
    if (k >= frames) continue;
    for (let c = 0; c < 2; c += 1) {
      let value = (Number(gN) / Number(gD)) * control[c][k];
      if (t >= segment.start && t < segment.end) value += wanted[c][t - segment.start];
      live[c][t] = clampInt16(value);
    }
  }
  return {
    id,
    rate: RETRIGGER_RATE,
    format: 'pcm16',
    description: '新击弦叠旧余振；唯一偏移 120，真实校准增益 3/4',
    live: {frames, channels: live},
    control: {frames, channels: control},
    witness,
    segment,
    offsetCandidates: [offset],
    gainRange: {min: '1/4', max: '3/2'},
    residualLimit: 8,
    expected: {status: 'signed', offset, gain: '3/4'}
  };
}

// Front witness has a repeated motif at two offsets: two exact ghosts.
export function makeGhostFrontPackage() {
  const id = 'ghost-front-two-ghosts';
  const frames = 4000;
  const offsetA = 160;
  const offsetB = 360;
  const front = {start: 120, end: 240};
  const segment = {start: 600, end: 1080};
  const control = stereoZeros(frames);
  const live = stereoZeros(frames);
  const motif = patternBlock(front.end - front.start, 303, 8500);

  for (let j = 0; j < front.end - front.start; j += 1) {
    const t = front.start + j;
    for (let c = 0; c < 2; c += 1) {
      control[c][t + offsetA] = motif[c][j];
      control[c][t + offsetB] = motif[c][j];
      live[c][t] = motif[c][j] / 2; // exact g=1/2
    }
  }

  const wanted = makeNewFragment(segment.end - segment.start, {seed: 404});
  const oldA = makeOldTail(segment.end - segment.start, {seed: 405, brightness: 0.7});
  const ghostB = makeMarkerTail(segment.end - segment.start, {seed: 505, tone: 311});
  for (let j = 0; j < segment.end - segment.start; j += 1) {
    const t = segment.start + j;
    for (let c = 0; c < 2; c += 1) {
      control[c][t + offsetA] = oldA[c][j];
      control[c][t + offsetB] = ghostB[c][j];
      live[c][t] = clampInt16(wanted[c][j] + 0.5 * oldA[c][j]);
    }
  }
  // Force the first extracted frames to differ unmistakably.
  live[0][segment.start] = 12000;
  live[1][segment.start] = 6000;
  control[0][segment.start + offsetA] = 0;
  control[1][segment.start + offsetA] = 0;
  control[0][segment.start + offsetB] = 4000;
  control[1][segment.start + offsetB] = -3000;

  return {
    id,
    rate: RETRIGGER_RATE,
    format: 'pcm16',
    description: '前窗重复母题造成两处重影；两个偏移在见证中同为零残差，片段首帧不同',
    live: {frames, channels: live},
    control: {frames, channels: control},
    witness: front,
    segment,
    offsetCandidates: [offsetA, offsetB],
    gainRange: {min: '1/2', max: '1'},
    residualLimit: 0,
    expected: {status: 'ambiguous', firstDifferenceFrame: 0, firstDifferenceChannel: 0}
  };
}

// Same two ghosts, but a rear window is added and matches only offset A.
export function makeRearExcludePackage() {
  const base = makeGhostFrontPackage();
  const id = 'rear-window-excludes-one-ghost';
  const frames = base.live.frames;
  const offsetA = 160;
  const offsetB = 360;
  const rear = {start: 1400, end: 1520};
  const rearMotif = patternBlock(rear.end - rear.start, 606, 7000);
  for (let j = 0; j < rear.end - rear.start; j += 1) {
    const t = rear.start + j;
    for (let c = 0; c < 2; c += 1) {
      base.control.channels[c][t + offsetA] = rearMotif[c][j];
      base.control.channels[c][t + offsetB] = clampInt16(rearMotif[c][j] * 1.37 + 1200);
      base.live.channels[c][t] = rearMotif[c][j] / 2;
    }
  }
  return {
    ...base,
    id,
    description: '前窗两重影；后窗只与偏移 A 的 1/2 增益严格一致，排除偏移 B',
    witness: undefined,
    witnessWindows: [base.witness, rear],
    residualLimit: 0,
    expected: {status: 'signed', offset: offsetA, gain: '1/2'}
  };
}

// Two windows (front/rear).  Each offset has an exact +/-E anchor pair at a
// different rational gain, so both calibrations are globally optimal at E=100
// while their segment first frames differ.
export function makeRearTiePackage() {
  const id = 'rear-window-two-equal-optima';
  const frames = 1024;
  const offsetA = 200;
  const offsetB = 500;
  const windows = [{start: 100, end: 102}, {start: 120, end: 122}];
  const segment = {start: 200, end: 248};
  const live = stereoZeros(frames);
  const control = stereoZeros(frames);

  for (const w of windows) {
    const ws = w.start;
    // Shared live anchor targets.
    live[0][ws] = 600; live[0][ws + 1] = 400;
    live[1][ws] = 700; live[1][ws + 1] = 500;

    // Calibration A: g=1/2, two same-x anchors give residuals +100/-100.
    control[0][ws + offsetA] = 1000; control[0][ws + 1 + offsetA] = 1000;
    control[1][ws + offsetA] = 1200; control[1][ws + 1 + offsetA] = 1200;

    // Calibration B: g=2/3; channel 1 is the +/-100 anchor pair.
    control[0][ws + offsetB] = 900; control[0][ws + 1 + offsetB] = 600;
    control[1][ws + offsetB] = 900; control[1][ws + 1 + offsetB] = 900;
  }

  // Segment first frame gives clearly different pre-quantization outputs.
  live[0][segment.start] = 10000;
  control[0][segment.start + offsetA] = 1000; // A: 10000 - 1/2*1000 = 9500
  control[0][segment.start + offsetB] = 3000; // B: 10000 - 2/3*3000 = 8000
  for (let j = 1; j < segment.end - segment.start; j += 1) {
    live[0][segment.start + j] = clampInt16(9000 * Math.sin(j * 0.35));
    live[1][segment.start + j] = clampInt16(8000 * Math.cos(j * 0.31));
    control[0][segment.start + j + offsetA] = clampInt16(400 * Math.sin(j * 0.2));
    control[0][segment.start + j + offsetB] = clampInt16(700 * Math.cos(j * 0.23));
  }

  return {
    id,
    rate: RETRIGGER_RATE,
    format: 'pcm16',
    description: '前后窗构造后，等优校准 A=(偏移200,1/2) 与 B=(偏移500,2/3)，残差同为100；新声首帧不同',
    live: {frames, channels: live},
    control: {frames, channels: control},
    witnessWindows: windows,
    segment,
    offsetCandidates: [offsetA, offsetB],
    gainRange: {min: '1/4', max: '3/4'},
    residualLimit: 100,
    expected: {
      status: 'ambiguous',
      calibrations: [
        {offset: offsetA, gain: '1/2'},
        {offset: offsetB, gain: '2/3'}
      ],
      firstDifferenceFrame: 0,
      firstDifferenceChannel: 0
    }
  };
}

// Offset is a single supplied integer; the witness maps to zero control/live
// samples, so every positive rational gain has the same zero witness residual.
export function makeGainAmbiguousPackage() {
  const id = 'offset-unique-gain-undetermined';
  const frames = 512;
  const offset = 80;
  const witness = {start: 100, end: 140};
  const segment = {start: 200, end: 248};
  const live = stereoZeros(frames);
  const control = stereoZeros(frames);
  // Witness-mapped control region is intentionally silent (tail below noise).
  for (let j = 0; j < segment.end - segment.start; j += 1) {
    const t = segment.start + j;
    live[0][t] = j === 0 ? 12000 : clampInt16(7000 * Math.sin(j * 0.4));
    live[1][t] = j === 0 ? -8000 : clampInt16(6500 * Math.cos(j * 0.37));
    control[0][t + offset] = j === 0 ? 2000 : clampInt16(900 * Math.sin(j * 0.22));
    control[1][t + offset] = j === 0 ? 1500 : clampInt16(800 * Math.cos(j * 0.19));
  }
  return {
    id,
    rate: RETRIGGER_RATE,
    format: 'pcm16',
    description: '偏移唯一；见证窗无旧振可定增益，增益连续不敏感，但片段含旧对照，导出新声随增益变化',
    live: {frames, channels: live},
    control: {frames, channels: control},
    witness,
    segment,
    offset: offset,
    gainRange: {min: '1/2', max: '2'},
    residualLimit: 0,
    expected: {status: 'ambiguous', offsetUnique: true, gainUndetermined: true}
  };
}

export function makeAllCalibrationFixtures() {
  return [
    makeValidPackage(),
    makeGhostFrontPackage(),
    makeRearExcludePackage(),
    makeRearTiePackage(),
    makeGainAmbiguousPackage()
  ];
}
