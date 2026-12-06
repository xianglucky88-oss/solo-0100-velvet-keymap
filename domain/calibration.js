import {integer, list, requireValue} from '../core/validation.js';

const PCM_MIN = -32768;
const PCM_MAX = 32767;
const MAX_SPEAKERS = 3;
const MAX_VALUES = 3;
const MAX_DELAYS = 3;
const GAIN_MIN = -16;
const GAIN_MAX = 16;
// 片段结束后仍纳入读数的帧数：延迟最多两帧，故需多观测两帧才能捕获全部迟到声能。
const TAIL_FRAMES = MAX_DELAYS - 1;

// 取笛卡尔积，顺序按各轴固定，用于在同一采样钟上枚举扬声器状态。
function cartesian(axes) {
  let rows = [[]];
  for (const axis of axes) {
    const next = [];
    for (const row of rows) for (const value of axis) next.push([...row, value]);
    rows = next;
  }
  return rows;
}

// 单测点单帧读数：各扬声器样值乘相应延迟增益后按到达帧叠加（全程整数运算）。
// source 超出序列长度（片段外）时，对应样值一律按零处理。
function readAt(model, point, frame) {
  let sum = 0;
  const clipLength = model.seq[0]?.length ?? model.frames;
  for (let s = 0; s < model.speakers; s += 1) {
    for (let d = 0; d < MAX_DELAYS; d += 1) {
      const source = frame - d;
      if (source >= 0 && source < clipLength) {
        sum += model.seq[s][source] * point.gains[s][d];
      }
    }
  }
  return sum;
}

// 由最近三帧样值 [frame-2, frame-1, frame] 计算单帧读数，历史不足按零填充。
function readTriplet(point, triplet) {
  let sum = 0;
  for (let s = 0; s < point.gains.length; s += 1) {
    for (let d = 0; d < MAX_DELAYS; d += 1) {
      const index = MAX_DELAYS - 1 - d; // d=0 -> 当前帧, d=1 -> 前一帧, d=2 -> 前两帧
      if (index >= 0) sum += triplet[index][s] * point.gains[s][d];
    }
  }
  return sum;
}

export function solveCalibration(input) {
  requireValue(input && typeof input === 'object', '须提供校音输入');
  const target = list(input.target, 1, 128, '观众席目标')
    .map((n) => integer(n, PCM_MIN, PCM_MAX, '目标 PCM16 样值'));
  const tolerance = integer(input.tolerance ?? 0, 0, 32767, '容差');
  const speakersInput = list(input.speakers, 1, MAX_SPEAKERS, '扬声器');
  const pointsInput = list(input.points, 2, 2, '测点');
  const model = {
    frames: target.length,
    horizon: target.length + TAIL_FRAMES,
    speakers: speakersInput.length,
    target,
    tolerance,
    allowed: [],
    points: [],
    seq: [],
  };
  for (const entry of speakersInput) {
    const values = list(entry.allowed, 1, MAX_VALUES, '许可 PCM16 样值')
      .map((n) => integer(n, PCM_MIN, PCM_MAX, '许可 PCM16 样值'));
    requireValue(values.includes(0), '每只扬声器许可值须含零');
    requireValue(new Set(values).size === values.length, '许可 PCM16 样值不得重复');
    model.allowed.push([...values].sort((a, b) => a - b));
  }
  for (const entry of pointsInput) {
    const gains = list(entry.gains, model.speakers, model.speakers, '测点增益');
    model.points.push({
      id: entry.id,
      gains: gains.map((row) => list(row, MAX_DELAYS, MAX_DELAYS, '逐延迟增益')
        .map((g) => integer(g, GAIN_MIN, GAIN_MAX, '增益'))),
    });
  }
  return runDP(model);
}

function runDP(model) {
  const {frames, horizon, speakers, allowed, target, tolerance, points} = model;
  const states = cartesian(allowed);
  const stateCount = states.length;
  const zeroState = new Array(speakers).fill(0);

  // layer[code]：到达该状态的最小邻区绝对读数累计；parents[frame][code] 指向上一层状态。
  let layer = new Array(stateCount).fill(0);
  const parents = new Array(horizon);

  for (let frame = 0; frame < horizon; frame += 1) {
    const inClip = frame < frames;
    // 片段外不放音：尾两帧所有扬声器只能取零。
    const choices = inClip ? states.map((_, code) => code) : states
      .map((state, code) => (state.every((value) => value === 0) ? code : -1))
      .filter((code) => code >= 0);
    const next = new Array(stateCount).fill(Infinity);
    const parent = new Array(stateCount).fill(-1);
    for (let code = 0; code < stateCount; code += 1) {
      if (!Number.isFinite(layer[code])) continue;
      for (const nextCode of choices) {
        const current = states[nextCode];
        // 同一采样钟上每帧至多一只扬声器可发非零样值，避免多只同时出声互相抵消。
        if (current.reduce((active, value) => active + (value !== 0 ? 1 : 0), 0) > 1) continue;
        // 读数仅与最近三帧样值有关：沿父链取回前两帧，片段外历史以零代替。
        const triplet = buildTriplet(parents, frame, code, states, zeroState);
        triplet[2] = current;
        const audience = readTriplet(points[0], triplet);
        // 含后两帧：片段内须逐帧命中目标（容差内），片段外观众席读数须回到零（目标外为零）。
        const wanted = inClip ? target[frame] : 0;
        if (Math.abs(audience - wanted) > tolerance) continue;
        const neighbor = readTriplet(points[1], triplet);
        if (audience < PCM_MIN || audience > PCM_MAX || neighbor < PCM_MIN || neighbor > PCM_MAX) continue;
        const candidate = layer[code] + Math.abs(neighbor);
        if (candidate < next[nextCode]) {
          next[nextCode] = candidate;
          parent[nextCode] = code;
        }
      }
    }
    parents[frame] = parent;
    layer = next;
  }

  let bestCode = -1;
  let bestCost = Infinity;
  for (let code = 0; code < stateCount; code += 1) {
    if (layer[code] < bestCost) {
      bestCost = layer[code];
      bestCode = code;
    }
  }
  if (bestCode < 0) return {feasible: false, reason: '无满足容差与不截幅约束的整数解'};

  // 回溯每帧状态并重建片段内等长序列（尾两帧为强制零，不写入 WAV）。
  const chosen = new Array(horizon);
  let code = bestCode;
  for (let frame = horizon - 1; frame >= 0; frame -= 1) {
    chosen[frame] = states[code];
    code = parents[frame][code];
  }
  const sequences = Array.from({length: speakers}, () => new Array(frames).fill(0));
  for (let frame = 0; frame < frames; frame += 1) {
    for (let s = 0; s < speakers; s += 1) sequences[s][frame] = chosen[frame][s];
  }
  model.seq = sequences;
  const evaluation = evaluate(model);
  if (bestCost !== evaluation.leakage) {
    throw new Error('求解器与独立评估漏音不一致');
  }
  return {
    feasible: true,
    frames,
    speakers,
    sequences,
    leakage: evaluation.leakage,
    audience: evaluation.audience.slice(0, frames),
    neighbor: evaluation.neighbor,
    tailAudience: evaluation.audience.slice(frames),
    tailNeighbor: evaluation.neighbor.slice(frames),
    residual: evaluation.residual,
    maxResidual: evaluation.maxResidual,
    clipped: evaluation.clipped,
    target,
    tolerance,
  };
}

// 恢复 frame 时刻某状态对应的 [frame-2, frame-1] 历史；第 3 槽由调用方填入当前帧。
// code 是 frame-1 层的状态编码，沿各层 parent 指针逐级向上回溯。
function buildTriplet(parents, frame, code, states, zeroState) {
  const triplet = [zeroState.slice(), zeroState.slice(), null];
  if (frame >= 1) {
    triplet[1] = states[code];
    if (frame >= 2) {
      const grand = parents[frame - 1][code];
      if (grand >= 0) triplet[0] = states[grand];
    }
  }
  return triplet;
}

// 完整评估：独立于求解器，按完整序列重算含尾两帧在内的两测点逐帧读数并校验约束。
export function evaluate(model) {
  const {frames, horizon, points, target, tolerance} = model;
  const span = horizon ?? frames + TAIL_FRAMES;
  const rows = points.map(() => new Array(span).fill(0));
  for (let frame = 0; frame < span; frame += 1) {
    for (let p = 0; p < points.length; p += 1) rows[p][frame] = readAt(model, points[p], frame);
  }
  const audience = rows[0];
  const neighbor = rows[1];
  const residual = audience.map((value, frame) => {
    const wanted = frame < frames ? target[frame] : 0;
    return Math.abs(value - wanted);
  });
  const maxResidual = residual.reduce((max, value) => Math.max(max, value), 0);
  let clipped = 0;
  for (const row of rows) for (const value of row) if (value < PCM_MIN || value > PCM_MAX) clipped += 1;
  // 漏音：观测窗（含后两帧）内邻区绝对读数总和。
  const leakage = neighbor.reduce((sum, value) => sum + Math.abs(value), 0);
  return {audience, neighbor, residual, maxResidual, withinTolerance: maxResidual <= tolerance, clipped, leakage};
}

export {readAt, PCM_MIN, PCM_MAX, MAX_SPEAKERS, MAX_VALUES, MAX_DELAYS, TAIL_FRAMES};
