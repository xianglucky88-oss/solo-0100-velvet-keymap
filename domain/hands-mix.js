import {makeVoice, readVoice} from './voice.js';
import {meter} from './peak.js';
import {loadHandsScore} from './hands-score.js';
import {planHands} from './hands-budget.js';

// 按签表渲染双手练习谱。
//
// 关键不变量：每枚键击的读头与包络都按原时间逐帧推进——即使该帧它没有分到
// 复音位（静音），readVoice 仍会被调用以推进 position；包络本身是帧的纯函数。
// 因此被抢断后撤下、稍后在空位恢复的键击，接回的正是原相位与原包络，而不是
// 从头重启。片段渲染从第 0 帧起推进同一套时钟，只收集 [start,end) 的混音，
// 求和顺序与全句完全一致，故片段逐样值等于同签表全句 WAV 的对应区间。

function runHands(score, plan, range) {
  if (!plan || plan.ok !== true) throw new Error('双手调度无解，无法渲染');
  const {rate, strikes, horizon} = score;
  const from = range?.from ?? 0;
  const to = range?.to ?? horizon;
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to > horizon || from >= to) {
    throw new Error('片段帧区间无效');
  }
  const length = to - from;
  const left = new Float32Array(length);
  const right = new Float32Array(length);
  // 每枚键击未经声像/增益叠加的单声道输出（含力度与包络），供相位证据核对。
  const tracks = Object.fromEntries(strikes.map(strike => [strike.id, new Float32Array(horizon)]));
  const voices = strikes.map(strike => makeVoice(strike.note, strike.region, rate));
  const indexById = new Map(strikes.map((strike, i) => [strike.id, i]));
  const placedIndexes = plan.segments.map(segment => new Set(segment.placed.map(id => indexById.get(id))));

  let segmentIndex = 0;
  for (let frame = 0; frame < to; frame += 1) {
    while (segmentIndex < plan.segments.length - 1 && frame >= plan.segments[segmentIndex].end) {
      segmentIndex += 1;
    }
    const placed = placedIndexes[segmentIndex];

    // 固定按原谱序遍历，保证全句与片段的浮点累加顺序逐帧相同。
    for (let i = 0; i < strikes.length; i += 1) {
      const strike = strikes[i];
      if (frame < strike.on || frame >= strike.naturalEnd) continue;
      const dry = readVoice(voices[i], frame);
      tracks[strike.id][frame] = dry;
      if (frame >= from && placed.has(i)) {
        const offset = frame - from;
        left[offset] += dry * voices[i].gains[0];
        right[offset] += dry * voices[i].gains[1];
      }
    }
  }

  return {left, right, rate, length, start: from, end: to, tracks, metrics: meter(left, right)};
}

export function renderHands(score, plan = planHands(score)) {
  return runHands(score, plan, {from: 0, to: score.horizon});
}

export function renderHandsFragment(score, plan, startFrame, endFrame) {
  return runHands(score, plan, {from: startFrame, to: endFrame});
}

// 把签表的在位片段转成与既有声部表兼容的 trace 行。
export function handsTrace(score, plan) {
  const rows = [];
  for (const strike of score.strikes) {
    const episodes = plan.placement[strike.id] ?? [];
    if (episodes.length === 0) {
      rows.push({note: strike.id, key: strike.key, sample: strike.region.sample.id,
        start: strike.on, exit: strike.on, reason: '未分配复音位'});
    }
    for (const [start, end] of episodes) {
      const stolen = plan.steals.some(steal => steal.strike === strike.id && steal.frame === end);
      const natural = strike.naturalEnd === end;
      rows.push({
        note: strike.id, key: strike.key, sample: strike.region.sample.id,
        start, exit: end,
        reason: stolen ? '复音抢断' : natural ? '自然结束' : '签表在位',
      });
    }
  }
  return rows;
}

// 供 renderScore 入口与 UI 使用：输入原始双手谱 → 规划 → 渲染。
// 无解时抛出带最早帧号的错误（planHands 本身返回结构化失败结果）。
export function renderHandsScore(input) {
  const score = loadHandsScore(input);
  const plan = planHands(score);
  if (!plan.ok) {
    throw new Error(`双手复音调度无解：最早无法满足累计硬要求的是第 ${plan.frame} 帧`
      + `（约 ${Number(plan.atMs).toFixed(1)} ms）：${plan.detail ?? plan.reason}`);
  }
  const rendered = renderHands(score, plan);
  return {...rendered, trace: handsTrace(score, plan), hands: plan, schedule: plan};
}
