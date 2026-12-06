// 双手练习谱试奏素材。
//
// 时间均以毫秒书写，载入时按输出采样率换算成整数帧（与 note-score 的换算一致）。
// 主试奏严格对应题面叙事：
//   - 总复音位 3，每手保底 1 位；
//   - 左手先放入两枚可选长音 L1、L2（“最初两枚长音”）；
//   - 右手在 1200ms 后新增必保音 R1，重点区间逐帧在位，且与 L1/L2 同响；
//   - 右手更早的素材 R0 在 R1 入位时仍在响，形成 4 键击争 3 位的挤压，
//     并在 1620ms（R0 自然结束帧）让出空位；
//   - 抢断限额 0 时，最优签表只能自始放弃低权重的前段加音 L2；
//   - 限额 1 时，L2 先响、在 R1 入位帧被撤下（计 1 次抢断），
//     并在 R0 自然结束让出的空位恢复——读头与包络按原时间持续推进。

function sinePcm({length, attack = 16, partials = 0.12, cycles = 11, amplitude = 14000, decay = 1}) {
  return Array.from({length}, (_, i) => {
    const ramp = Math.min(1, i / Math.max(1, attack));
    const tail = decay === 1 ? 1 : Math.pow(Math.max(0, 1 - i / length), decay);
    const wave = Math.sin(i * Math.PI * 2 * cycles / 200)
      + partials * Math.sin(i * Math.PI * 4 * cycles / 200);
    return Math.round(amplitude * ramp * tail * wave);
  });
}

const longA = () => ({
  id: '长弦A', root: 57, rate: 8000, loop: [48, 248],
  pcm: sinePcm({length: 264, attack: 32, partials: 0.12}),
});
const longB = () => ({
  id: '长弦B', root: 60, rate: 8000, loop: [24, 120],
  pcm: sinePcm({length: 160, attack: 10, partials: 0.4, cycles: 13}),
});
const shortSample = () => ({
  id: '短样', root: 60, rate: 8000,
  pcm: sinePcm({length: 96, attack: 1, partials: 0.2, cycles: 18, amplitude: 12000, decay: 1.6}),
});

// 主试奏：3 位、每手保底 1 位。stealLimit 由调用方覆盖为 0 或 1。
export function handsTrial() {
  return {
    version: 1,
    rate: 8000,
    maximum: 3,
    hands: {L: 1, R: 1},
    stealLimit: 1,
    samples: [longA(), longB(), shortSample()],
    regions: [
      {sample: '长弦A', low: 36, high: 59, soft: 1, hard: 127, gain: 0.85, pan: -0.35,
       attack: 8, decay: 60, sustain: 0.7, release: 120},
      {sample: '长弦B', low: 60, high: 84, soft: 1, hard: 127, gain: 0.8, pan: 0.35,
       attack: 6, decay: 50, sustain: 0.6, release: 120},
      {sample: '短样', low: 36, high: 84, soft: 1, hard: 127, gain: 0.9, pan: 0,
       attack: 1, decay: 10, sustain: 0.5, release: 80},
    ],
    strikes: [
      {id: 'L1', hand: 'L', at: 0, length: 3000, key: 48, velocity: 72},
      {id: 'L2', hand: 'L', at: 0, length: 3000, key: 55, velocity: 64},
      {id: 'R0', hand: 'R', at: 0, length: 1500, key: 60, velocity: 80},
      {id: 'R1', hand: 'R', at: 1200, length: 2400, key: 64, velocity: 96},
    ],
    emphasis: [
      {id: 'eL1', strike: 'L1', start: 0, end: 3000, weight: 3},
      {id: 'eL2', strike: 'L2', start: 0, end: 3000, weight: 1},
      {id: 'eR0', strike: 'R0', start: 0, end: 1500, weight: 5},
      {id: 'eR1', strike: 'R1', start: 1200, end: 3600, weight: 10, required: true},
    ],
  };
}

// 短样本在静音段中自然结束：96 个采样（约 12ms）即耗尽非循环样本，
// 而记谱跨度（含释音）到 480ms，之后全是静音尾巴。
export function shortEndingTrial() {
  return {
    version: 1,
    rate: 8000,
    maximum: 3,
    hands: {L: 1, R: 1},
    stealLimit: 0,
    samples: [shortSample()],
    regions: [
      {sample: '短样', low: 36, high: 84, soft: 1, hard: 127, gain: 0.9, pan: 0,
       attack: 1, decay: 10, sustain: 0.5, release: 80},
    ],
    strikes: [
      {id: 'S1', hand: 'L', at: 0, length: 400, key: 48, velocity: 80},
    ],
    emphasis: [],
  };
}

// 自然结束恰逢右手入位：E1 的 deadline = 100ms 音长 + 50ms 释音 = 150ms，
// 恰好等于 R1 的起键帧（rate 8000 下都是第 1200 帧）。
export function naturalEntryTrial() {
  return {
    version: 1,
    rate: 8000,
    maximum: 3,
    hands: {L: 1, R: 1},
    stealLimit: 0,
    samples: [longA(), longB()],
    regions: [
      {sample: '长弦A', low: 36, high: 59, soft: 1, hard: 127, gain: 0.85, pan: -0.3,
       attack: 2, decay: 20, sustain: 0.6, release: 50},
      {sample: '长弦B', low: 60, high: 84, soft: 1, hard: 127, gain: 0.8, pan: 0.35,
       attack: 6, decay: 50, sustain: 0.6, release: 120},
    ],
    strikes: [
      {id: 'E1', hand: 'L', at: 0, length: 100, key: 38, velocity: 70},
      {id: 'R1', hand: 'R', at: 150, length: 800, key: 64, velocity: 90},
    ],
    emphasis: [
      {id: 'eR', strike: 'R1', start: 150, end: 950, weight: 4, required: true},
    ],
  };
}

// 无解样例：3 位，但第 400 帧（50ms）起有 4 枚必保键击逐帧在位。
// 前 50ms 只有 A/B/C 三枚硬要求，第 50ms D 入位即无法满足。
export function infeasibleTrial() {
  return {
    version: 1,
    rate: 8000,
    maximum: 3,
    hands: {L: 0, R: 0},
    stealLimit: 0,
    samples: [longA()],
    regions: [
      {sample: '长弦A', low: 0, high: 127, soft: 1, hard: 127, gain: 0.8, pan: 0,
       attack: 8, decay: 60, sustain: 0.7, release: 120},
    ],
    strikes: [
      {id: 'A', hand: 'L', at: 0, length: 1000, key: 48, velocity: 70},
      {id: 'B', hand: 'L', at: 0, length: 1000, key: 50, velocity: 70},
      {id: 'C', hand: 'L', at: 0, length: 1000, key: 52, velocity: 70},
      {id: 'D', hand: 'L', at: 50, length: 1000, key: 54, velocity: 70},
    ],
    emphasis: [
      {id: 'eA', strike: 'A', start: 0, end: 1000, weight: 2, required: true},
      {id: 'eB', strike: 'B', start: 0, end: 1000, weight: 2, required: true},
      {id: 'eC', strike: 'C', start: 0, end: 1000, weight: 2, required: true},
      {id: 'eD', strike: 'D', start: 50, end: 1050, weight: 2, required: true},
    ],
  };
}

// 平手裁决样例：1 位、无保底、两枚同起止同权重的可选键击，
// 加权和与抢断数完全相同，应按谱序让靠前的 A 在位。
export function tiebreakTrial() {
  return {
    version: 1,
    rate: 8000,
    maximum: 1,
    hands: {L: 0, R: 0},
    stealLimit: null,
    samples: [longA()],
    regions: [
      {sample: '长弦A', low: 0, high: 127, soft: 1, hard: 127, gain: 0.8, pan: 0,
       attack: 8, decay: 60, sustain: 0.7, release: 100},
    ],
    strikes: [
      {id: 'A', hand: 'L', at: 0, length: 1000, key: 48, velocity: 70},
      {id: 'B', hand: 'L', at: 0, length: 1000, key: 50, velocity: 70},
    ],
    emphasis: [
      {id: 'eA', strike: 'A', start: 0, end: 1000, weight: 7},
      {id: 'eB', strike: 'B', start: 0, end: 1000, weight: 7},
    ],
  };
}
