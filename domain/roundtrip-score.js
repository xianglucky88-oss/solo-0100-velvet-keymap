// 整谱往返循环工单：校验、按“每个录音只选一个类型 1 候选”做联选，
// 支持剪辑点输出帧约束与两点有向帧差约束；无解返回结构化冲突。
// 平手时按录音顺序、候选 ID 升序枚举，取最小 ID 序列。

import {integer, list, requireValue, text} from '../core/validation.js';
import {envelopeConfig} from './envelope-config.js';
import {envelope} from './envelope.js';
import {eviction} from './voice-budget.js';
import {phaseIncrement} from './pitch.js';
import {planRtClip} from './roundtrip-loop.js';

export const DEFAULT_ENVELOPE = {attack: 0, decay: 0, sustain: 1, release: 1200};

const OPS = {
  gte: (a, b) => a >= b,
  lte: (a, b) => a <= b,
  gt: (a, b) => a > b,
  lt: (a, b) => a < b,
  eq: (a, b) => a === b,
};

export function validateWorkOrder(input) {
  requireValue(input && typeof input === 'object', '工单须为对象');
  requireValue(input.version === 1, '工单版本须为 1');
  const rate = integer(input.rate, 8000, 48000, '成品采样率');
  const maximum = integer(input.maximum ?? 2, 1, 12, '复音位数');
  const envelopeMs = envelopeConfig({...DEFAULT_ENVELOPE, ...(input.envelope ?? {})});

  const recordings = list(input.recordings, 1, 24, '录音目录').map((row, index) => {
    const id = text(row.id, '录音 ID');
    requireValue(!input.recordings.slice(0, index).some((r) => r.id === id), `录音 ID 重复：${id}`);
    return {id, file: typeof row.file === 'string' ? row.file : null};
  });
  const recordingIds = new Set(recordings.map((r) => r.id));

  const parts = list(input.parts, 1, 80, '键击').map((note, index) => {
    const id = text(note.id, '键击 ID');
    requireValue(!input.parts.slice(0, index).some((n) => n.id === id), `键击 ID 重复：${id}`);
    requireValue(recordingIds.has(note.recording), `键击 ${id} 引用未知录音 ${note.recording}`);
    const at = integer(note.at, 0, 7000, `键击 ${id} 起音毫秒`);
    const length = integer(note.length, 10, 1000, `键击 ${id} 按住毫秒`);
    const key = integer(note.key, 0, 127, `键击 ${id} 音高`);
    const velocity = integer(note.velocity ?? 100, 1, 127, `键击 ${id} 力度`);
    const gain = note.gain ?? 1;
    requireValue(Number.isFinite(gain) && gain >= 0 && gain <= 2, `键击 ${id} 增益无效`);
    return {
      id, index, recording: note.recording, at, length, key, velocity, gain,
      start: Math.round(at * rate / 1000),
      end: Math.round((at + length) * rate / 1000),
    };
  });
  const partIds = new Set(parts.map((p) => p.id));

  const constraints = Array.isArray(input.constraints) ? input.constraints.map((c, i) => validateConstraint(c, i, partIds)) : [];
  let forced = null;
  if (input.selection?.forced) {
    requireValue(typeof input.selection.forced === 'object', 'forced 选择须为录音 ID 到候选 ID 的映射');
    forced = {...input.selection.forced};
    for (const [recId, candId] of Object.entries(forced)) {
      requireValue(recordingIds.has(recId), `forced 选择引用未知录音 ${recId}`);
      requireValue(Number.isInteger(candId), `录音 ${recId} 的 forced 候选 ID 须为整数`);
    }
  }
  return {version: 1, rate, maximum, envelope: envelopeMs, recordings, parts, constraints, selection: forced ? {forced} : null};
}

function validateConstraint(c, index, partIds) {
  requireValue(c && typeof c === 'object', `约束 #${index} 须为对象`);
  const op = c.op ?? 'gte';
  requireValue(Object.hasOwn(OPS, op), `约束 #${index} 的比较符 ${op} 不支持`);
  if (c.kind === 'clipFrame') {
    requireValue(partIds.has(c.part), `clipFrame 约束引用未知键击 ${c.part}`);
    integer(c.frame, 0, 10_000_000, '剪辑点帧');
    return {kind: 'clipFrame', part: c.part, op, frame: c.frame};
  }
  if (c.kind === 'frameDiff') {
    let a; let b;
    if (typeof c.from === 'string' && typeof c.to === 'string') {
      a = c.from; b = c.to; // 有向差 = clip(to) - clip(from)
    } else {
      a = c.a; b = c.b;    // 有向差 = clip(a) - clip(b)
    }
    requireValue(partIds.has(a) && partIds.has(b), 'frameDiff 约束引用未知键击');
    integer(c.frames, -10_000_000, 10_000_000, '有向帧差');
    return {kind: 'frameDiff', a, b, op, frames: c.frames, directional: c.from ? 'to-from' : 'a-b'};
  }
  throw new Error(`约束 #${index} 类型 ${c.kind} 不支持（仅 clipFrame / frameDiff）`);
}

// 谱内被往返候选覆盖的录音，按工单 recordings 顺序作为选择变量。
export function selectionVariables(work, catalog) {
  return work.recordings
    .map((row) => {
      const rec = catalog.get(row.id);
      const candidates = rec?.roundtrips ?? [];
      return {id: row.id, candidates: [...candidates].sort((a, b) => a.id - b.id)};
    })
    .filter((variable) => variable.candidates.length > 0 && work.parts.some((p) => p.recording === variable.id));
}

function cartesian(lists) {
  let combos = [[]];
  for (const list of lists) {
    const next = [];
    for (const prefix of combos) for (const value of list) next.push([...prefix, value]);
    combos = next;
  }
  return combos;
}

export function assignmentSequence(work, catalog, assignment) {
  return selectionVariables(work, catalog).map((variable) => assignment[variable.id]);
}

// 预算复音抢位：返回每个键击被淘汰的帧（null 表示存活）。与 mix 的
// 触发/淘汰顺序和 voice-budget.eviction 完全一致。
export function simulateBudget(work) {
  const releaseFrames = envelope(work.envelope, work.rate).release;
  const ordered = [...work.parts].sort((a, b) => a.start - b.start || a.index - b.index);
  const active = [];
  const evictedAt = new Map();
  for (const part of ordered) {
    for (let i = active.length - 1; i >= 0; i -= 1) {
      if (part.start >= active[i].deadline) active.splice(i, 1);
    }
    if (active.length === work.maximum) {
      const index = eviction(active, part.start);
      const [prior] = active.splice(index, 1);
      evictedAt.set(prior.id, part.start);
    }
    active.push({id: part.id, start: part.start, end: part.end, deadline: part.end + releaseFrames, note: {start: part.start, end: part.end}});
  }
  return evictedAt;
}

// 计算某选择下每个往返键击的首次出口剪辑帧。
export function planAssignment(work, catalog, assignment) {
  const schedule = simulateBudget(work);
  const clips = {};
  for (const part of work.parts) {
    const rec = catalog.get(part.recording);
    const candId = assignment[part.recording];
    const cand = rec?.roundtrips.find((item) => item.id === candId);
    if (!cand) { clips[part.id] = null; continue; }
    const increment = phaseIncrement({key: part.key}, {rate: rec.rate, root: rec.root}, work.rate);
    const plan = planRtClip({cand, increment, startFrame: part.start, endFrame: part.end});
    clips[part.id] = {
      partId: part.id,
      recordingId: rec.id,
      loopId: cand.id,
      frame: plan.cueFrame,
      elapsed: plan.elapsed,
      endFrame: part.end,
      startFrame: part.start,
      evictedAt: schedule.get(part.id) ?? null,
    };
  }
  return {clips, schedule};
}

function constraintValue(constraint, clips) {
  if (constraint.kind === 'clipFrame') return clips[constraint.part]?.frame ?? null;
  const ca = clips[constraint.a];
  const cb = clips[constraint.b];
  if (!ca || !cb) return null;
  return constraint.directional === 'to-from' ? cb.frame - ca.frame : ca.frame - cb.frame;
}

export function evaluateConstraints(work, {clips, schedule}) {
  const failures = [];
  const releaseFrames = envelope(work.envelope, work.rate).release;
  for (const constraint of work.constraints) {
    const refs = constraint.kind === 'clipFrame' ? [constraint.part] : [constraint.a, constraint.b];
    for (const id of refs) {
      const clip = clips[id];
      if (!clip) { failures.push(`键击 ${id} 没有可用的往返剪辑点`); continue; }
      if (clip.frame < clip.endFrame) failures.push(`键击 ${id} 的越过末点帧 ${clip.frame} 早于松键帧 ${clip.endFrame}`);
      if (clip.frame >= clip.endFrame + releaseFrames) {
        failures.push(`键击 ${id} 的剪辑点 ${clip.frame} 已晚于释音截止 ${clip.endFrame + releaseFrames}，不再混音`);
      }
      if (clip.evictedAt != null && clip.evictedAt <= clip.frame) {
        failures.push(`键击 ${id} 在剪辑点 ${clip.frame} 之前已于 ${clip.evictedAt} 被抢位`);
      }
    }
    const value = constraintValue(constraint, clips);
    const target = constraint.kind === 'clipFrame' ? constraint.frame : constraint.frames;
    if (value === null) failures.push(`约束无法求值（${constraint.kind}）`);
    else if (!OPS[constraint.op](value, target)) {
      failures.push(`约束 ${describeConstraint(constraint)} 不满足：实际 ${value}，要求 ${constraint.op} ${target}`);
    }
  }
  return failures;
}

export function describeConstraint(c) {
  if (c.kind === 'clipFrame') return `键击 ${c.part} 剪辑帧 ${c.op} ${c.frame}`;
  // 规范化后 a/b 即比较两端：to-from 表示差值为 clip(b) - clip(a)（b 相对 a 更晚）。
  const orientation = c.directional === 'to-from' ? `${c.b} 相对 ${c.a}` : `${c.a} 相对 ${c.b}`;
  return `${orientation} 的有向帧差 ${c.op} ${c.frames}`;
}

// 联选：枚举全部录音×候选组合（字典序），返回第一个满足工单的选择；
// 全部无解时返回 conflict 与逐组合证据。
export function selectLoops(work, catalog) {
  const variables = selectionVariables(work, catalog);
  const lists = variables.map((v) => v.candidates.map((c) => c.id));
  const combos = cartesian(lists);
  const evaluated = [];
  for (const seq of combos) {
    const assignment = Object.fromEntries(variables.map((v, i) => [v.id, seq[i]]));
    const planned = planAssignment(work, catalog, assignment);
    const failures = evaluateConstraints(work, planned);
    const clipSummary = Object.fromEntries(Object.entries(planned.clips).map(([id, clip]) => [id, clip ? clip.frame : null]));
    evaluated.push({idSequence: seq, assignment, clips: clipSummary, ok: failures.length === 0, failures});
    if (failures.length === 0) {
      return {status: 'selected', assignment, idSequence: seq, clips: planned.clips, evaluated};
    }
  }
  return {
    status: 'conflict',
    reason: `没有任何循环 ID 序列满足工单（共评估 ${combos.length} 组）`,
    evaluated,
  };
}

export function resolveForcedAssignment(work, catalog, forced) {
  const variables = selectionVariables(work, catalog);
  const assignment = {};
  for (const variable of variables) {
    const candId = forced[variable.id];
    requireValue(Number.isInteger(candId) && variable.candidates.some((c) => c.id === candId),
      `录音 ${variable.id} 的 forced 候选 ${candId} 不在候选列表`);
    assignment[variable.id] = candId;
  }
  return assignment;
}
