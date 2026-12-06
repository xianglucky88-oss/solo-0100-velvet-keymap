// 整谱往返剪辑渲染：工单 + 事务目录 + 选定的候选 assignment -> 单声道混音、
// cue 事件与声部证据。试听（浏览器播放同一 encodeCuedWave 字节）与 WAV
// 交付都走这里，不允许另起一套时序。

import {envelope} from './envelope.js';
import {envelopeGain} from './envelope.js';
import {eviction} from './voice-budget.js';
import {phaseIncrement} from './pitch.js';
import {takeSample} from './resample.js';
import {wrap} from './sample-loop.js';
import {validateWorkOrder, selectLoops, resolveForcedAssignment} from './roundtrip-score.js';
import {createRtState, rtBeforeFrame, rtAfterFrame, rtRead} from './roundtrip-loop.js';

function makeVoice(part, rec, env, rate, assignment) {
  const note = {start: part.start, end: part.end, key: part.key};
  const trace = {
    note: part.id, key: part.key, start: part.start, sample: rec.id,
    loopId: null, cueFrame: null, reachedTail: false, exit: null, reason: '自然结束',
  };
  const base = {
    part, rec, env, note, trace,
    strength: part.gain * part.velocity / 127,
    deadline: part.end + env.release,
  };
  const candId = assignment?.[rec.id];
  const cand = rec.roundtrips.find((item) => item.id === candId);
  if (cand) {
    const increment = phaseIncrement({key: part.key}, {rate: rec.rate, root: rec.root}, rate);
    return {
      ...base, kind: 'rt', cand,
      state: createRtState({cand, increment, startFrame: part.start, endFrame: part.end}),
    };
  }
  // 普通样本与 smpl type 0 向前循环：沿用既有 takeSample + wrap 方案。
  const loop = rec.forward ? [rec.forward.first, rec.forward.last + 1] : null;
  return {
    ...base, kind: 'legacy', loop, position: 0,
    increment: phaseIncrement({key: part.key}, {rate: rec.rate, root: rec.root}, rate),
  };
}

function voiceEnded(voice, frame) {
  if (frame >= voice.deadline) return true;
  if (voice.kind === 'rt') return Boolean(voice.tailDone);
  return !voice.loop && voice.position >= voice.rec.pcm.length;
}

function readVoice(voice, frame, cues) {
  const gain = envelopeGain(voice.env, voice, frame) * voice.strength;
  if (voice.kind === 'rt') {
    const state = voice.state;
    const cueEvent = rtBeforeFrame(state, frame);
    const sample = rtRead(voice.rec, state.pos) * gain;
    if (cueEvent) {
      voice.trace.cueFrame = state.cueFrame;
      voice.trace.reachedTail = true;
      voice.trace.loopId = voice.cand.id;
      cues.push({
        id: cues.length + 1,
        partId: voice.part.id,
        recordingId: voice.rec.id,
        loopId: voice.cand.id,
        frame: state.cueFrame,
      });
    }
    rtAfterFrame(state, frame);
    if (state.cued && state.pos >= voice.rec.frames) voice.tailDone = true;
    return sample;
  }
  const source = {pcm: voice.rec.pcm, loop: voice.loop};
  const sample = takeSample(source, voice.position) * gain;
  voice.position = wrap(voice.position + voice.increment, voice.loop);
  return sample;
}

export function renderSelection(work, catalog, assignment) {
  const rate = work.rate;
  const maximum = work.maximum;
  const env = envelope(work.envelope, rate);
  const length = Math.max(1, ...work.parts.map((part) => part.end + env.release));
  const frames = new Float32Array(length);
  const cues = [];
  const trace = [];
  const active = [];
  const ordered = [...work.parts].sort((a, b) => a.start - b.start || a.index - b.index);
  let next = 0;

  for (let frame = 0; frame < length; frame += 1) {
    for (let i = active.length - 1; i >= 0; i -= 1) {
      if (voiceEnded(active[i], frame)) {
        active[i].trace.exit = frame;
        active.splice(i, 1);
      }
    }
    while (ordered[next]?.start === frame) {
      const part = ordered[next++];
      const rec = catalog.get(part.recording);
      if (!rec) throw new Error(`工单引用未知录音 ${part.recording}`);
      if (active.length === maximum) {
        const [prior] = active.splice(eviction(active, frame), 1);
        prior.trace.exit = frame;
        prior.trace.reason = '复音淘汰';
      }
      const voice = makeVoice(part, rec, env, rate, assignment);
      trace.push(voice.trace);
      active.push(voice);
    }
    for (const voice of active) frames[frame] += readVoice(voice, frame, cues);
  }
  for (const voice of active) voice.trace.exit = length;

  let peak = 0;
  let clipped = 0;
  for (let i = 0; i < frames.length; i += 1) {
    const magnitude = Math.abs(frames[i]);
    if (magnitude > peak) peak = magnitude;
    if (magnitude >= 1) clipped += 1;
  }
  return {rate, frames, length, cues, trace, metrics: {peak, clipped}};
}

// 交付入口：校验工单 -> 联选（或 forced）-> 用同一方案渲染。
// 冲突时返回 status:'conflict' 且不产生 render，调用方不得覆盖旧试奏产物。
export function deliverRoundtrip(input, catalog) {
  const work = validateWorkOrder(input);
  if (work.selection) {
    const assignment = resolveForcedAssignment(work, catalog, work.selection.forced);
    const render = renderSelection(work, catalog, assignment);
    return {status: 'selected', mode: 'forced', work, assignment, idSequence: Object.values(assignment), render};
  }
  const solution = selectLoops(work, catalog);
  if (solution.status === 'conflict') return {status: 'conflict', work, ...solution};
  const render = renderSelection(work, catalog, solution.assignment);
  return {status: 'selected', mode: 'joint', work, ...solution, render};
}
