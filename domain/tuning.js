import {integer, list, requireValue} from '../core/validation.js';

export const TUNING_CENT_CAP = 12;
export const TUNING_MAX_POLYPHONY = 5;

export class TuningError extends Error {
  constructor(message) {
    super(message);
    this.name = 'TuningError';
  }
}

const PITCH_CLASSES = {
  C: 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4,
  F: 5, 'F#': 6, Gb: 6, G: 7, 'G#': 8, Ab: 8, A: 9,
  'A#': 10, Bb: 10, B: 11
};

export function parsePitch(value, label) {
  if (Number.isInteger(value)) return integer(value, 0, 127, label);
  requireValue(typeof value === 'string' && value.trim().length > 0, `${label}须为 MIDI 音高或音名`);
  const text = value.trim();
  const named = text.match(/^([A-Ga-g])([#b♯♭]?)(?:(-?\d+))?$/);
  requireValue(Boolean(named), `${label}音名无效`);
  const letter = named[1].toUpperCase();
  const accidental = (named[2] ?? '').replace('♯', '#').replace('♭', 'b');
  const pitchClass = PITCH_CLASSES[letter + accidental] ?? PITCH_CLASSES[letter];
  const octave = named[3] === undefined ? 4 : Number(named[3]);
  requireValue(Number.isInteger(octave) && octave >= -1 && octave <= 9, `${label}八度无效`);
  const midi = (octave + 1) * 12 + pitchClass;
  return integer(midi, 0, 127, label);
}

function alias(object, names) {
  for (const name of names) if (object[name] !== undefined && object[name] !== null) return object[name];
  return undefined;
}

function parseAnchor(row) {
  const key = parsePitch(alias(row, ['key', 'pitch', 'note']), '锚点音高');
  const cents = integer(
    alias(row, ['cents', 'value', 'deviation', 'detune']) ?? 0,
    -TUNING_CENT_CAP, TUNING_CENT_CAP, '锚点音分'
  );
  const points = [];
  const frames = alias(row, ['frames']);
  if (Array.isArray(frames)) {
    for (const frame of frames) points.push({key, frame: integer(frame, 0, 1_000_000, '锚点帧'), cents});
  } else if (alias(row, ['from', 'start', 'fromFrame', 'startFrame']) !== undefined) {
    const from = integer(alias(row, ['from', 'start', 'fromFrame', 'startFrame']), 0, 1_000_000, '锚点起始帧');
    const to = integer(alias(row, ['to', 'end', 'toFrame', 'endFrame']) ?? from, from, 1_000_000, '锚点结束帧');
    requireValue(to - from <= 200_000, '单个锚点区间过长');
    for (let frame = from; frame <= to; frame += 1) points.push({key, frame, cents});
  } else {
    const frame = integer(alias(row, ['frame', 'at', 'frameIndex']) ?? 0, 0, 1_000_000, '锚点帧');
    points.push({key, frame, cents});
  }
  return points;
}

export function parseTuning(raw, maximum) {
  if (raw === null || raw === undefined || raw.enabled === false) return null;
  requireValue(typeof raw === 'object' && !Array.isArray(raw), '调律配置须为对象');
  integer(maximum, 1, 12, '复音位');
  requireValue(maximum <= TUNING_MAX_POLYPHONY, `启用整音分微调时复音位最多为 ${TUNING_MAX_POLYPHONY}`);

  const maxCents = integer(
    alias(raw, ['maxCents', 'limit', 'cap', 'range', 'absoluteLimit']) ?? TUNING_CENT_CAP,
    0, TUNING_CENT_CAP, '偏差绝对上限'
  );
  const step = integer(
    alias(raw, ['step', 'stepLimit', 'maxStep', 'slew']) ?? 1,
    0, TUNING_CENT_CAP, '每帧变调步幅'
  );

  const targetRows = list(alias(raw, ['targets', 'rules', 'intervals']) ?? [], 0, 128, '调律目标');
  const targets = targetRows.map((row, index) => {
    requireValue(typeof row === 'object' && !Array.isArray(row), `第 ${index + 1} 条调律目标无效`);
    const low = parsePitch(alias(row, ['low', 'lower', 'from', 'a', 'lowKey']), '低音键');
    const high = parsePitch(alias(row, ['high', 'upper', 'to', 'b', 'highKey']), '高音键');
    requireValue(low < high, `第 ${index + 1} 条目标的低音键须低于高音键`);
    const cents = integer(
      alias(row, ['cents', 'target', 'correction', 'delta', 'offset']) ?? 0,
      -1200, 1200, '目标修正音分'
    );
    const weight = integer(alias(row, ['weight', 'w']) ?? 1, 1, 1_000_000, '目标权重');
    return {low, high, cents, weight};
  });

  const anchorRows = list(alias(raw, ['anchors', 'anchor']) ?? [], 0, 256, '调律锚点');
  const anchors = anchorRows.flatMap(parseAnchor);
  requireValue(anchors.length <= 200_000, '调律锚点数量超出允许范围');
  for (const anchor of anchors) {
    requireValue(Math.abs(anchor.cents) <= maxCents, '锚点偏差超出偏差绝对上限');
  }

  return {enabled: true, maxCents, step, targets, anchors};
}

function frameMetrics(keys, values, targets) {
  let maxLoss = 0;
  let sumLoss = 0;
  for (const target of targets) {
    const lowIndex = keys.indexOf(target.low);
    const highIndex = keys.indexOf(target.high);
    if (lowIndex < 0 || highIndex < 0) continue;
    const difference = values[highIndex] - values[lowIndex];
    const loss = target.weight * Math.abs(difference - target.cents);
    if (loss > maxLoss) maxLoss = loss;
    sumLoss += loss;
  }
  let absolute = 0;
  for (const value of values) absolute += Math.abs(value);
  return {maxLoss, sumLoss, absolute};
}

function compareCost(a, b) {
  return a.sumLoss - b.sumLoss || a.movement - b.movement || a.absolute - b.absolute;
}

function compareMovementCost(a, b) {
  return a.movement - b.movement || a.absolute - b.absolute;
}

function transitionMovement(previousKeys, previousValues, keys, values, step) {
  let movement = 0;
  for (let index = 0; index < keys.length; index += 1) {
    const previousIndex = previousKeys.indexOf(keys[index]);
    if (previousIndex < 0) continue;
    const change = Math.abs(values[index] - previousValues[previousIndex]);
    if (change > step) return null;
    movement += change;
  }
  return movement;
}

function buildFrameConstraints(keys, targets, threshold) {
  const constraints = [];
  for (const target of targets) {
    const lowIndex = keys.indexOf(target.low);
    const highIndex = keys.indexOf(target.high);
    if (lowIndex < 0 || highIndex < 0) continue;
    let minDifference = -Infinity;
    let maxDifference = Infinity;
    if (threshold !== null) {
      const allowedError = Math.floor(threshold / target.weight);
      minDifference = target.cents - allowedError;
      maxDifference = target.cents + allowedError;
    }
    constraints.push({lowIndex, highIndex, minDifference, maxDifference});
  }
  return constraints;
}

// 键组按 MIDI 音高排序，因此每条目标的低端一定先于高端赋值；可在递归中即时剪枝。
function enumerateFrameAssignments(keys, domains, constraints) {
  if (keys.length === 0) return [[]];
  const result = [];
  const values = new Array(keys.length);
  const visit = (index) => {
    if (index === keys.length) {
      result.push(values.slice());
      return;
    }
    for (const value of domains[index]) {
      values[index] = value;
      let valid = true;
      for (const constraint of constraints) {
        if (constraint.highIndex !== index) continue;
        const difference = value - values[constraint.lowIndex];
        if (difference < constraint.minDifference || difference > constraint.maxDifference) {
          valid = false;
          break;
        }
      }
      if (valid) visit(index + 1);
    }
  };
  visit(0);
  return result;
}

function reconstruct(finalNode, length) {
  const assignments = new Array(length);
  let node = finalNode;
  for (let frame = length - 1; frame >= 0; frame -= 1) {
    assignments[frame] = node.values;
    node = node.parent;
  }
  return assignments;
}

function enumerateIntegerRange(min, max) {
  const result = [];
  for (let value = min; value <= max; value += 1) result.push(value);
  return result;
}

function buildProjectionIndex(keys, previousKeys, previousNodes) {
  const commonKeys = keys.filter((key) => previousKeys.includes(key));
  const previousIndexByKey = new Map(previousKeys.map((key, index) => [key, index]));
  const projectionIndex = new Map();
  for (const predecessor of previousNodes) {
    const projection = commonKeys.map((key) => predecessor.values[previousIndexByKey.get(key)]);
    const projectionKey = projection.join(',');
    const existing = projectionIndex.get(projectionKey);
    if (!existing || compareCost(predecessor.cost, existing.cost) < 0) {
      projectionIndex.set(projectionKey, predecessor);
    }
  }
  return {commonKeys, projectionIndex};
}

function chooseBestPredecessor({
  keys, values, previousNodes, previousKeys, tuning, metrics, compare, projection
}) {
  const {commonKeys, projectionIndex} = projection;
  const currentCommon = commonKeys.map((key) => values[keys.indexOf(key)]);
  const neighborDomains = currentCommon.map((current) => enumerateIntegerRange(
    Math.max(-tuning.maxCents, current - tuning.step),
    Math.min(tuning.maxCents, current + tuning.step)
  ));
  const neighborCount = neighborDomains.reduce((count, domain) => count * domain.length, 1);

  let bestPredecessor = null;
  let bestCost = null;
  const consider = (predecessor, movement) => {
    const cost = {
      sumLoss: predecessor.cost.sumLoss + metrics.sumLoss,
      movement: predecessor.cost.movement + movement,
      absolute: predecessor.cost.absolute + metrics.absolute
    };
    if (!bestCost || compare(cost, bestCost) < 0) {
      bestCost = cost;
      bestPredecessor = predecessor;
    }
  };

  if (neighborCount <= previousNodes.length) {
    const neighborValues = new Array(commonKeys.length);
    const visitNeighbors = (index) => {
      if (index === commonKeys.length) {
        const predecessor = projectionIndex.get(neighborValues.join(','));
        if (!predecessor) return;
        const movement = neighborValues.reduce((sum, previousValue, keyIndex) =>
          sum + Math.abs(currentCommon[keyIndex] - previousValue), 0);
        consider(predecessor, movement);
        return;
      }
      for (const value of neighborDomains[index]) {
        neighborValues[index] = value;
        visitNeighbors(index + 1);
      }
    };
    visitNeighbors(0);
  } else {
    for (const predecessor of previousNodes) {
      const movement = transitionMovement(previousKeys, predecessor.values, keys, values, tuning.step);
      if (movement === null) continue;
      consider(predecessor, movement);
    }
  }

  return bestPredecessor ? {predecessor: bestPredecessor, cost: bestCost} : null;
}

function findAnyPredecessor({keys, values, previousNodes, previousKeys, tuning, projection}) {
  const {commonKeys, projectionIndex} = projection;
  const currentCommon = commonKeys.map((key) => values[keys.indexOf(key)]);
  const neighborDomains = currentCommon.map((current) => enumerateIntegerRange(
    Math.max(-tuning.maxCents, current - tuning.step),
    Math.min(tuning.maxCents, current + tuning.step)
  ));
  const neighborCount = neighborDomains.reduce((count, domain) => count * domain.length, 1);

  if (neighborCount <= previousNodes.length) {
    const neighborValues = new Array(commonKeys.length);
    let found = null;
    const visitNeighbors = (index) => {
      if (found) return;
      if (index === commonKeys.length) {
        found = projectionIndex.get(neighborValues.join(',')) ?? null;
        return;
      }
      for (const value of neighborDomains[index]) {
        neighborValues[index] = value;
        visitNeighbors(index + 1);
      }
    };
    visitNeighbors(0);
    return found;
  }

  for (const predecessor of previousNodes) {
    if (transitionMovement(previousKeys, predecessor.values, keys, values, tuning.step) !== null) {
      return predecessor;
    }
  }
  return null;
}

function solvePath({length, frameKeys, tuning, anchorByFrame, threshold, tie = true}) {
  let previousNodes = null;
  let finalNode = null;
  const zeroCost = {sumLoss: 0, movement: 0, absolute: 0};

  for (let frame = 0; frame < length; frame += 1) {
    const keys = frameKeys[frame];
    const forced = anchorByFrame.get(frame);
    const domains = keys.map((key) => {
      const anchored = forced?.get(key);
      return anchored === undefined ? Array.from(
        {length: tuning.maxCents * 2 + 1},
        (_, index) => index - tuning.maxCents
      ) : [anchored];
    });
    const constraints = buildFrameConstraints(keys, tuning.targets, threshold);
    const candidates = enumerateFrameAssignments(keys, domains, constraints);
    const projection = frame > 0 && previousNodes
      ? buildProjectionIndex(keys, frameKeys[frame - 1], previousNodes)
      : null;

    const nodes = [];
    for (const values of candidates) {
      const metrics = frameMetrics(keys, values, tuning.targets);

      if (frame === 0 || !previousNodes) {
        nodes.push({
          values,
          cost: tie ? {sumLoss: metrics.sumLoss, movement: 0, absolute: metrics.absolute} : zeroCost,
          parent: null
        });
        continue;
      }

      if (!tie) {
        const predecessor = findAnyPredecessor({
          keys,
          values,
          previousNodes,
          previousKeys: frameKeys[frame - 1],
          tuning,
          projection
        });
        if (predecessor) nodes.push({values, cost: zeroCost, parent: predecessor});
        continue;
      }

      const chosen = chooseBestPredecessor({
        keys,
        values,
        previousNodes,
        previousKeys: frameKeys[frame - 1],
        tuning,
        metrics,
        compare: compareCost,
        projection
      });
      if (chosen) nodes.push({values, cost: chosen.cost, parent: chosen.predecessor});
    }

    if (nodes.length === 0) return null;
    previousNodes = nodes;
    finalNode = tie
      ? nodes.reduce((best, node) => !best || compareCost(node.cost, best.cost) < 0 ? node : best, null)
      : nodes[0];
  }

  return reconstruct(finalNode, length);
}

function solveKeyRun(key, frames, tuning, anchorByFrame) {
  const values = Array.from({length: tuning.maxCents * 2 + 1}, (_, index) => index - tuning.maxCents);
  let dp = values.map((value) => ({
    value,
    cost: {movement: 0, absolute: Math.abs(value)},
    parent: null
  }));

  for (let position = 0; position < frames.length; position += 1) {
    const frame = frames[position];
    const anchored = anchorByFrame.get(frame)?.get(key);
    const domain = anchored === undefined ? values : [anchored];
    if (position === 0) {
      dp = domain.map((value) => ({value, cost: {movement: 0, absolute: Math.abs(value)}, parent: null}));
      continue;
    }

    const next = [];
    for (const value of domain) {
      let best = null;
      for (const predecessor of dp) {
        const movement = Math.abs(value - predecessor.value);
        if (movement > tuning.step) continue;
        const cost = {
          movement: predecessor.cost.movement + movement,
          absolute: predecessor.cost.absolute + Math.abs(value)
        };
        if (!best || compareMovementCost(cost, best.cost) < 0) best = {node: predecessor, cost};
      }
      if (best) next.push({value, cost: best.cost, parent: best.node});
    }
    if (next.length === 0) return null;
    dp = next;
  }

  const final = dp.reduce((best, node) =>
    !best || compareMovementCost(node.cost, best.cost) < 0 ? node : best, null);
  const result = new Array(frames.length);
  let node = final;
  for (let position = frames.length - 1; position >= 0; position -= 1) {
    result[position] = node.value;
    node = node.parent;
  }
  return result;
}

// 没有目标对时，各音高互不耦合；按连续合格段独立求满足锚点与步幅的最短/最近零轨迹。
function solveIndependentKeys({length, frameKeys, tuning, anchorByFrame}) {
  const assignments = Array.from({length}, () => []);
  const keys = new Set(frameKeys.flat());

  for (const key of keys) {
    let runStart = -1;
    const finishRun = (endExclusive) => {
      if (runStart < 0) return;
      const frames = [];
      for (let frame = runStart; frame < endExclusive; frame += 1) frames.push(frame);
      const trajectory = solveKeyRun(key, frames, tuning, anchorByFrame);
      if (!trajectory) throw new TuningError('调律无解：锚定值或连续帧步幅约束无法同时满足，已停止交件。');
      frames.forEach((frame, index) => {
        assignments[frame][frameKeys[frame].indexOf(key)] = trajectory[index];
      });
      runStart = -1;
    };

    for (let frame = 0; frame <= length; frame += 1) {
      const present = frame < length && frameKeys[frame].includes(key);
      if (present && runStart < 0) runStart = frame;
      if (!present) finishRun(frame);
    }
  }
  return assignments;
}

export function solveTuning({length, frameKeys, tuning}) {
  const anchorByFrame = new Map();
  for (const anchor of tuning.anchors) {
    if (anchor.frame < 0 || anchor.frame >= length) {
      throw new TuningError(`调律锚点帧 ${anchor.frame} 超出试听范围 0..${length - 1}`);
    }
    if (!frameKeys[anchor.frame].includes(anchor.key)) {
      throw new TuningError(
        `调律锚点无效：音高 ${anchor.key} 在帧 ${anchor.frame} 未作为按旧规则获位且未松开的声部实际参与；`
        + '该锚点不能达到，已停止交件。'
      );
    }
    let frameMap = anchorByFrame.get(anchor.frame);
    if (!frameMap) {
      frameMap = new Map();
      anchorByFrame.set(anchor.frame, frameMap);
    }
    if (frameMap.has(anchor.key) && frameMap.get(anchor.key) !== anchor.cents) {
      throw new TuningError(`帧 ${anchor.frame} 音高 ${anchor.key} 的锚定值互相冲突`);
    }
    frameMap.set(anchor.key, anchor.cents);
  }

  let assignments;
  if (tuning.targets.length === 0) {
    assignments = solveIndependentKeys({length, frameKeys, tuning, anchorByFrame});
  } else {
    let upper = 0;
    for (const target of tuning.targets) {
      const extreme = Math.max(
        Math.abs(-2 * tuning.maxCents - target.cents),
        Math.abs(2 * tuning.maxCents - target.cents)
      );
      upper = Math.max(upper, target.weight * extreme);
    }

    const feasibilityCache = new Map();
    const feasible = (threshold) => {
      if (!feasibilityCache.has(threshold)) {
        const path = solvePath({
          length, frameKeys, tuning, anchorByFrame, threshold, tie: false
        });
        feasibilityCache.set(threshold, path !== null);
      }
      return feasibilityCache.get(threshold);
    };

    // 先用只判断可行性的 DP 做指数+二分；找到最小最坏损失后，再用带同分规则的 DP 重建计划。
    if (feasible(0)) {
      assignments = solvePath({length, frameKeys, tuning, anchorByFrame, threshold: 0, tie: true});
    } else {
      let low = 0;
      let high = 1;
      while (!feasible(high)) {
        if (high >= upper) {
          throw new TuningError('调律无解：偏差范围、步幅或锚点约束无法满足，已停止交件。');
        }
        high = Math.min(upper, high * 2);
      }

      while (high - low > 1) {
        const middle = Math.floor((low + high) / 2);
        if (feasible(middle)) high = middle;
        else low = middle;
      }
      assignments = solvePath({length, frameKeys, tuning, anchorByFrame, threshold: high, tie: true});
      if (!assignments) throw new TuningError('调律无解：最小最坏损失路径重建失败，已停止交件。');
    }
  }

  const frames = frameKeys.map((keys, frame) => {
    const deviations = {};
    keys.forEach((key, index) => { deviations[key] = assignments[frame][index]; });
    const metrics = frameMetrics(keys, assignments[frame], tuning.targets);
    return {
      frame,
      keys: [...keys],
      deviations,
      loss: metrics.maxLoss,
      weightedLoss: metrics.sumLoss,
      tails: []
    };
  });
  const maxLoss = frames.reduce((maximum, frame) => Math.max(maximum, frame.loss), 0);

  return {
    enabled: true,
    status: 'optimal',
    algorithm: 'integer-cent-minimax-dp',
    maxCents: tuning.maxCents,
    step: tuning.step,
    maxLoss,
    maximumLoss: maxLoss,
    targets: tuning.targets.map((target) => ({...target})),
    anchors: tuning.anchors.map((anchor) => ({...anchor})),
    frames
  };
}
