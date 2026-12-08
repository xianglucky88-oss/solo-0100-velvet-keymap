import {panGains} from './pan.js';

// 共鸣组状态：idle 未起声 / sustain 成组发声 / fading 散组衰减 / silent 归零待起声。
export function makeGroup(cfg) {
  return {
    key: pairKeyOf(cfg),
    cfg,
    state: 'idle',
    head: 0,
    gain: 1,
    fadeFrames: 0,
    bornFrame: -1,
    lastPresentFrame: -1,
    checkedBounds: false,
    muted: false,
    justFinishedFade: false,
    trace: {
      pair: [cfg.a, cfg.b],
      start: null,
      end: null,
      states: [],
      fades: [],
      boundsRejected: [],
      presentFrames: 0,
      fadeFrames: 0
    }
  };
}

function pairKeyOf(cfg) {
  return cfg.a < cfg.b ? `${cfg.a}|${cfg.b}` : `${cfg.b}|${cfg.a}`;
}

function heldBoth(cfg, heldKeys) {
  return heldKeys.has(cfg.a) && heldKeys.has(cfg.b);
}

// 同帧换手：本帧仍两键齐按则组不散，读头与状态全部延续。
export function updateGroup(group, frame, heldKeys) {
  const cfg = group.cfg;
  const together = heldBoth(cfg, heldKeys);
  if (group.state === 'idle' || group.state === 'silent') {
    if (together) startSounding(group, frame);
  } else if (group.state === 'sustain') {
    if (!together) beginFade(group, frame);
  } else if (group.state === 'fading') {
    if (together) {
      // 归零前重组：沿原读头恢复标称音量。
      group.state = 'sustain';
      group.gain = 1;
      group.bornFrame = frame;
      group.checkedBounds = false;
      group.muted = false;
      group.trace.states.push([frame, '重组']);
    }
  }
  if (group.state === 'fading') {
    group.fadeFrames += 1;
    group.gain = Math.max(0, 1 - group.fadeFrames / Math.max(1, cfg.release));
    if (group.fadeFrames >= cfg.release) {
      // 散组后边循环边线性衰减，归零后进入 silent，等待下次从首帧起声。
      group.state = 'silent';
      group.gain = 0;
      group.justFinishedFade = true;
      if (group.trace.end === null) group.trace.end = frame;
    }
  }
  const present = group.state === 'sustain' || group.state === 'fading';
  if (present) {
    group.lastPresentFrame = frame;
    group.trace.presentFrames += 1;
  }
  // 衰减帧在转 silent 的同一帧仍计入，保证总数恰为释音时长。
  if (group.justFinishedFade) {
    group.trace.fadeFrames += 1;
    group.justFinishedFade = false;
  } else if (group.state === 'fading') {
    group.trace.fadeFrames += 1;
  }
  return present;
}

function startSounding(group, frame) {
  const cfg = group.cfg;
  if (group.state === 'silent') {
    // 归零后从首帧起声。
    group.head = 0;
  }
  group.state = 'sustain';
  group.gain = 1;
  group.fadeFrames = 0;
  group.bornFrame = frame;
  group.checkedBounds = false;
  group.muted = false;
  group.trace.start = group.trace.start === null ? frame : group.trace.start;
  group.trace.states.push([frame, '起声']);
}

function beginFade(group, frame) {
  group.state = 'fading';
  group.fadeFrames = 0;
  group.trace.fades.push(frame);
  group.trace.states.push([frame, '散组']);
}

// 读头推进：先走来料段，再在循环段内回绕；散组衰减时仍边循环边读。
export function advanceHead(group) {
  const cfg = group.cfg;
  const loopStart = cfg.onset;
  const loopEnd = cfg.onset + cfg.loop;
  const current = group.head;
  group.head += 1;
  if (group.head >= loopEnd) {
    group.head = loopStart + (group.head - loopStart) % Math.max(1, loopEnd - loopStart);
  }
  return current;
}

export function resonanceGains(group) {
  const base = panGains(group.cfg.pan);
  return [base[0] * group.cfg.gain * group.gain, base[1] * group.cfg.gain * group.gain];
}

// 某组混入主音前的左右声道样值范围检查，每次起声的首帧判定一次；越界则本次起声全程静默。
export function passesBounds(group, frame, leftSample, rightSample) {
  const bounds = group.cfg.bounds;
  if (group.muted) return false;
  if (!bounds || group.checkedBounds || group.state !== 'sustain' || frame !== group.bornFrame) {
    return true;
  }
  group.checkedBounds = true;
  const inRange = (value, range) => value >= range[0] && value <= range[1];
  const ok = inRange(leftSample, bounds.left) && inRange(rightSample, bounds.right);
  if (!ok) {
    group.muted = true;
    group.trace.boundsRejected.push({frame, left: leftSample, right: rightSample});
  }
  return ok;
}

export function isPresent(group) {
  return group.state === 'sustain' || group.state === 'fading';
}
