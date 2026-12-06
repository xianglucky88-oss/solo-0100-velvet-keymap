import {handsTrial} from '../domain/hands-demo.js';
import {loadHandsScore} from '../domain/hands-score.js';
import {planHands} from '../domain/hands-budget.js';
import {renderHands, renderHandsFragment} from '../domain/hands-mix.js';
import {encodeWave} from '../domain/wave.js';
import {byId, node} from './document.js';
import {bindAudio} from './listen.js';
import {showTable} from './table.js';

// 双手复音位试奏面板：同一份签表渲染全句与片段，
// 并在页面内核对片段逐样值等于全句 WAV 对应区间。
function fragmentMatches(full, fragment, start, end) {
  for (let i = 0; i < end - start; i += 1) {
    if (!Object.is(fragment.left[i], full.left[start + i])
      || !Object.is(fragment.right[i], full.right[start + i])) return false;
  }
  const fullBytes = encodeWave(full);
  const fragmentBytes = encodeWave(fragment);
  const a = new Uint8Array(fullBytes.buffer, 44 + start * 4, (end - start) * 4);
  const b = fragmentBytes.subarray(44);
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return false;
  return true;
}

function addPlayer(box, title, bytes) {
  const wrap = node('div');
  const caption = node('p', title);
  caption.style.margin = '0.4rem 0 0.15rem';
  const audio = node('audio');
  audio.controls = true;
  audio.preload = 'none';
  bindAudio(audio, bytes);
  wrap.append(caption, audio);
  box.append(wrap);
}

export function mountHands() {
  const trial = handsTrial();
  const window = [9000, 14000];
  const runs = [0, 1].map(limit => {
    const score = loadHandsScore({...trial, stealLimit: limit});
    const plan = planHands(score);
    if (!plan.ok) throw new Error(`限额 ${limit} 无解：第 ${plan.frame} 帧`);
    const full = renderHands(score, plan);
    const fragment = renderHandsFragment(score, plan, window[0], window[1]);
    return {
      limit, plan,
      fullBytes: encodeWave(full),
      fragmentBytes: encodeWave(fragment),
      equal: fragmentMatches(full, fragment, window[0], window[1]),
    };
  });
  const [zero, one] = runs;
  const rate = trial.rate;
  const ms = frame => Math.round(frame * 1000 / rate);

  byId('hands-summary').textContent =
    `总位 ${trial.maximum}，每手保底 1 位。零抢断签表 W=${zero.plan.weighted}、抢断 0，`
    + '自始放弃前段可选长音 L2；一次抢断签表 W=' + one.plan.weighted + '、抢断 1：'
    + `L2 于 ${ms(one.plan.steals[0].frame)}ms 随右手必保音 R1 入位被撤，`
    + `在 ${ms(one.plan.segments[3].start)}ms（R0 自然结束）的空位按原相位与包络恢复。`
    + ` 片段（${ms(window[0])}–${ms(window[1])}ms）与同签表全句 WAV 逐样值相等：${runs.every(r => r.equal) ? '通过' : '失败'}。`;

  const audioBox = byId('hands-audio');
  addPlayer(audioBox, `抢断限额 0 · 全句 WAV（L2 前段放弃）`, zero.fullBytes);
  addPlayer(audioBox, `抢断限额 1 · 全句 WAV（L2 先响→抢断→空位恢复）`, one.fullBytes);
  addPlayer(audioBox, `抢断限额 1 · 片段试听 ${ms(window[0])}–${ms(window[1])}ms`, one.fragmentBytes);

  showTable(byId('hands-table'), ['区间 ms', '段长帧', '在位键击', '段加权'],
    one.plan.segments.map(segment => [
      `${ms(segment.start)}–${ms(segment.end)}`,
      segment.length,
      segment.placed.join('、'),
      segment.weight,
    ]));

  byId('hands-status').textContent =
    `抢断记录：${one.plan.steals.map(s => `${s.hand} 手 ${s.strike} @${ms(s.frame)}ms`).join('；')}。`
    + '另两项旁验（短样本在静音中自然结束、自然结束恰逢右手入位）由「npm run check -- hands」断言：'
    + '均不虚占位、不耗抢断，且片段与全句 WAV 对应区间逐样值一致。';
}
