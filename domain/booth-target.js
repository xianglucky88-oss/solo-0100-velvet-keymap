import {integer, requireValue} from '../core/validation.js';

const FULL_SCALE = 32768;
const PCM_MIN = -32768;
const PCM_MAX = 32767;
const MAX_FRAMES = 128;

// 声像前总和母线：混音器在施加左右声像增益之前逐帧相加得到的单声道信号。
export function monoSum(mix) {
  requireValue(mix?.mono instanceof Float32Array || Array.isArray(mix?.mono), '混音结果须含声像前 mono 母线');
  return Float32Array.from(mix.mono);
}

// 满幅 32768 量化到最近整数；恰为半格时向远离零的方向取整。
export function quantizeHalfAway(value) {
  const scaled = value * FULL_SCALE;
  if (scaled >= 0) return Math.min(PCM_MAX, Math.floor(scaled + 0.5));
  return Math.max(PCM_MIN, -Math.floor(-scaled + 0.5));
}

// 从指定起点取至多 128 帧声像前总和，量化为观众席目标；起点之后的片段外一律为零。
export function boothTarget({mono, start, frames}) {
  requireValue(mono && typeof mono.length === 'number', '须提供声像前单声道母线');
  const begin = integer(start, 0, mono.length - 1, '起点帧');
  const span = integer(frames ?? MAX_FRAMES, 1, MAX_FRAMES, '目标帧数');
  const target = new Array(span).fill(0);
  for (let i = 0; i < span; i += 1) {
    const source = begin + i;
    if (source < mono.length) target[i] = quantizeHalfAway(mono[source]);
    // 越界（片段外）保持零。
  }
  return target;
}

export {FULL_SCALE, PCM_MIN, PCM_MAX, MAX_FRAMES};
