// 往返（交替 / ping-pong，smpl type 1）连续路径状态机。
//
// 帧记账约定（与交付 cue 帧号同一套，题目验收值即由此产生）：
// - 候选首末帧 [first, last] 为包含的整数帧，D = last - first；
// - 把“包含两端的一条腿”的跨距记为 L = last - first + 1，三角往返的折回
//   走廊为坐标 [first, last + 1]：上端恰好落在末帧之后的第一帧（尾音起点
//   边界）。 unity 速率下一个完整往返周期为 2L 个输出帧；
// - 每输出帧在当前连续坐标上做线性插值取样，随后按方向推进 increment
//   （源帧/输出帧，已含采样率与移调比），折回用越界镜像反射，步长再大也
//   沿连续路径走足距离，不靠整数取模丢路程；
// - 按住时两端都折返；松键（frame >= note.end）后：沿当下方向继续，向后则
//   先在起点 first 折返（“回程先经起点”，端点取已折返方向），再正向读到
//   末帧 last —— 该帧即剪辑/cue 锚点；下一帧起沿源数据进入末点后的尾音，
//   上端不再折返。
//
// 规划器（选循环时预算剪辑点）与混音渲染器必须共用本状态机，保证试听、
// WAV、工单约束看到的是同一个剪辑点帧。

export const RT_EPS = 1e-7;

export function rtLegSpan(cand) {
  return cand.last - cand.first + 1;
}

export function createRtState({cand, increment, startFrame, endFrame}) {
  if (!(cand.last > cand.first)) throw new Error('往返候选首末帧须不同');
  if (!Number.isFinite(increment) || increment <= 0) throw new Error('往返移调步长须为正数');
  return {
    cand,
    inc: increment,
    startFrame,
    endFrame,
    // 当前帧用于取样的连续源坐标；起音第一帧从首帧（源头）进入往返。
    pos: cand.first,
    dir: 1,
    released: false,
    cued: false,
    cueFrame: null,
    cueCoord: null,
    turns: [],
  };
}

// 每帧取样前调用：维护松键边界，并在松键后的正向出口腿首次抵达末帧时
// 记录剪辑点（cue）。返回本帧产生的 cue 事件或 null。
export function rtBeforeFrame(state, frame) {
  state.released = frame >= state.endFrame;
  if (!state.cued && state.released && state.dir === 1 && state.pos + RT_EPS >= state.cand.last) {
    state.cued = true;
    state.cueFrame = frame;
    state.cueCoord = state.pos;
    return {frame, coord: state.pos, candId: state.cand.id};
  }
  return null;
}

// 连续线性插值取样；坐标超出 data 帧范围时返回 0（尾音自然耗尽）。
export function rtRead(recording, coord) {
  const pcm = recording.pcm;
  const n = pcm.length;
  if (!Number.isFinite(coord) || coord < 0) return pcm[0] ?? 0;
  if (coord >= n) return 0;
  const index = Math.floor(coord);
  const fraction = coord - index;
  const first = pcm[index];
  const next = pcm[Math.min(index + 1, n - 1)];
  return first + (next - first) * fraction;
}

function reflectHeld(raw, lo, hi, state, frame) {
  let p = raw;
  let dir = state.dir;
  let guard = 0;
  // 越界镜像：p' = 2*bound - p，连续且不丢路程；单步跨越多端点时循环折回。
  while (p > hi || p < lo) {
    if (p > hi) {
      state.turns.push({frame, bound: hi, side: 'end', from: raw, to: 2 * hi - p});
      p = 2 * hi - p;
      dir = -1;
    } else {
      state.turns.push({frame, bound: lo, side: 'start', from: raw, to: 2 * lo - p});
      p = 2 * lo - p;
      dir = 1;
    }
    if (++guard > 100000) throw new Error('往返折回次数异常');
  }
  state.pos = p;
  state.dir = dir;
}

// 每帧取样后调用：推进连续相位并应用按住折返 / 松键出口规则。
export function rtAfterFrame(state, frame) {
  const {cand, inc} = state;
  const lo = cand.first;
  const hi = cand.last + 1; // 末帧之后的边界（尾音第一帧坐标）
  if (!state.released) {
    reflectHeld(state.pos + state.dir * inc, lo, hi, state, frame);
    return;
  }
  if (state.dir === 1) {
    // 正向出口：越过末帧后直接进入尾音方向，不再在上端折返。
    state.pos += inc;
    return;
  }
  // 松键时当下方向为反向：继续回程，经过起点后按已折返方向转正向。
  const raw = state.pos - inc;
  if (raw < lo) {
    state.turns.push({frame, bound: lo, side: 'release-start', from: raw, to: 2 * lo - raw});
    state.pos = 2 * lo - raw;
    state.dir = 1;
  } else {
    state.pos = raw;
  }
}

// 只跑状态机、不取音频，预算某个键击在某候选下的首次出口剪辑帧。
export function planRtClip({cand, increment, startFrame, endFrame, maxFrames = 4_000_000}) {
  const state = createRtState({cand, increment, startFrame, endFrame});
  for (let frame = startFrame; frame < startFrame + maxFrames; frame += 1) {
    rtBeforeFrame(state, frame);
    if (state.cued) {
      return {cueFrame: state.cueFrame, cueCoord: state.cueCoord, elapsed: frame - startFrame, turns: state.turns.length};
    }
    rtAfterFrame(state, frame);
  }
  throw new Error(`候选 ${cand.id} 的往返剪辑点规划超过 ${maxFrames} 帧`);
}

// 供移调/跨端点验证使用：以“始终按住”方式跑 N 帧，返回每帧取样坐标与
// 折返事件，便于与独立三角折叠模型对账。
export function simulateHeldPath({cand, increment, frames, startFrame = 0}) {
  const state = createRtState({cand, increment, startFrame, endFrame: Number.POSITIVE_INFINITY});
  const coords = new Float64Array(frames);
  for (let k = 0; k < frames; k += 1) {
    const frame = startFrame + k;
    rtBeforeFrame(state, frame);
    coords[k] = state.pos;
    rtAfterFrame(state, frame);
  }
  return {coords, turns: state.turns};
}
