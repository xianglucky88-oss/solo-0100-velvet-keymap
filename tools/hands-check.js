import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';

import {handsTrial, shortEndingTrial, naturalEntryTrial, infeasibleTrial, tiebreakTrial} from '../domain/hands-demo.js';
import {loadHandsScore} from '../domain/hands-score.js';
import {planHands, buildTimeline} from '../domain/hands-budget.js';
import {renderHands, renderHandsFragment, renderHandsScore} from '../domain/hands-mix.js';
import {renderScore} from '../domain/compile.js';
import {encodeWave} from '../domain/wave.js';
import {makeVoice, readVoice} from '../domain/voice.js';

// 独立的暴力求解器：自行枚举每段全部子集并 DFS 全句签表，
// 用题面同一字典序（W 最大 → C 最小 → 帧/谱序位向量）取最优，
// 用来交叉验证 hands-budget 的分层 DP + 贪心重建。
function bruteBest(rawInput, limit) {
  const score = loadHandsScore({...rawInput, stealLimit: limit});
  const {segments} = buildTimeline(score);
  const n = score.strikes.length;
  const hands = [...new Set(score.strikes.map(s => s.hand))];
  const optionSets = segments.map(segment => {
    const alive = segment.alive;
    const options = [];
    for (let mask = 0; mask < 2 ** alive.length; mask += 1) {
      const members = [];
      for (let k = 0; k < alive.length; k += 1) if ((mask >> k) & 1) members.push(alive[k].index);
      if (members.length > score.slots) continue;
      let feasible = true;
      for (const hand of hands) {
        const aliveCount = alive.filter(s => s.hand === hand).length;
        const floor = Math.min(score.guaranteeMap[hand] ?? 0, aliveCount);
        if (members.filter(i => score.strikes[i].hand === hand).length < floor) feasible = false;
      }
      for (const zone of segment.zones) {
        if (zone.required && !members.includes(zone.strike.index)) feasible = false;
      }
      if (!feasible) continue;
      let weight = 0;
      for (const zone of segment.zones) if (members.includes(zone.strike.index)) weight += zone.weight * segment.length;
      let words = 0n;
      for (const index of members) words |= 1n << BigInt(n - 1 - index);
      options.push({members: [...members].sort((a, b) => a - b), weight, words});
    }
    return options;
  });

  let best = null;
  const path = [];
  const dfs = (s, used, weight, tieWords) => {
    if (used > limit) return;
    if (s === segments.length) {
      const ids = path.map((j, k) => optionSets[k][j].members.map(i => score.strikes[i].id));
      const candidate = {weight, used, tieWords, ids};
      if (!best
        || candidate.weight > best.weight
        || (candidate.weight === best.weight && candidate.used < best.used)
        || (candidate.weight === best.weight && candidate.used === best.used && candidate.tieWords > best.tieWords)) {
        best = candidate;
      }
      return;
    }
    optionSets[s].forEach((option, j) => {
      let added = 0;
      if (s > 0) {
        const previous = optionSets[s - 1][path[s - 1]];
        const boundary = segments[s].start;
        for (const index of previous.members) {
          if (option.members.includes(index)) continue;
          const strike = score.strikes[index];
          if (strike.naturalEnd > boundary) added += 1;
        }
      }
      path[s] = j;
      dfs(s + 1, used + added, weight + option.weight, tieWords * (1n << BigInt(n)) + option.words);
    });
  };
  dfs(0, 0, 0, 0n);
  return best;
}

function expectOptimal(rawInput, limit) {
  const plan = planHands(loadHandsScore({...rawInput, stealLimit: limit}));
  assert.equal(plan.ok, true, `限额 ${limit} 应存在可行签表`);
  const brute = bruteBest(rawInput, limit);
  assert.ok(brute, '暴力求解应找到签表');
  assert.equal(plan.weighted, brute.weight, `W 应等于暴力最优（限额 ${limit}）`);
  assert.equal(plan.stealCount, brute.used, `抢断数应等于暴力最优（限额 ${limit}）`);
  assert.deepEqual(plan.segments.map(s => s.placed), brute.ids, `签表序列应与暴力字典序最优一致（限额 ${limit}）`);
  return plan;
}

function assertFragmentIdentical(full, fragment, start, end) {
  assert.equal(fragment.left.length, end - start);
  for (let i = 0; i < end - start; i += 1) {
    assert.ok(Object.is(fragment.left[i], full.left[start + i]), `左声道第 ${start + i} 帧须逐样值相等`);
    assert.ok(Object.is(fragment.right[i], full.right[start + i]), `右声道第 ${start + i} 帧须逐样值相等`);
  }
  const fullWav = encodeWave(full);
  const fragmentWav = encodeWave(fragment);
  const fullSlice = Buffer.from(fullWav).subarray(44 + start * 4, 44 + end * 4);
  const fragmentData = Buffer.from(fragmentWav).subarray(44);
  assert.ok(fullSlice.equals(fragmentData), '片段 WAV 的 PCM16 数据须等于全句 WAV 对应区间');
}

// 单枚键击独立连续读头参考轨迹：证明恢复时接回原相位与原包络。
function standaloneTrack(score, id) {
  const strike = score.strikes.find(s => s.id === id);
  const voice = makeVoice(strike.note, strike.region, score.rate);
  const reference = new Float32Array(score.horizon);
  for (let frame = strike.on; frame < strike.naturalEnd; frame += 1) {
    reference[frame] = readVoice(voice, frame);
  }
  return reference;
}

function runHandsCheck() {
  let passed = 0;
  const step = (name, fn) => { fn(); passed += 1; console.log(`OK hands/${name}`); };

  // 1) 主试奏 · 零抢断：必须自始放弃前段可选长音 L2。
  step('zero-steal-abandons-front-long-note', () => {
    const plan = expectOptimal(handsTrial(), 0);
    assert.equal(plan.stealCount, 0);
    assert.deepEqual(plan.steals, []);
    assert.equal(plan.weighted, 335040);
    assert.deepEqual(plan.segments[0].placed, ['L1', 'R0']);
    for (const segment of plan.segments) {
      if (segment.start < 12960) assert.ok(!segment.placed.includes('L2'), `第 ${segment.start} 帧段不应在位 L2`);
    }
    assert.deepEqual(plan.placement.L2, [[12960, 24960]]);
    assert.deepEqual(plan.placement.L1, [[0, 24960]]);
    assert.deepEqual(plan.placement.R0, [[0, 12960]]);
    assert.deepEqual(plan.placement.R1, [[9600, 29760]]);
  });

  // 2) 主试奏 · 一次抢断：L2 先响、在 R1 入位帧被撤、R0 自然结束让空位后恢复。
  step('one-steal-sound-withdraw-restore', () => {
    const plan = expectOptimal(handsTrial(), 1);
    assert.equal(plan.stealCount, 1);
    assert.deepEqual(plan.steals, [{frame: 9600, atMs: 1200, strike: 'L2', hand: 'L', order: 1}]);
    assert.deepEqual(plan.segments[0].placed, ['L1', 'L2', 'R0']);
    assert.deepEqual(plan.segments[1].placed, ['L1', 'R0', 'R1']);
    assert.deepEqual(plan.segments[2].placed, ['L1', 'R0', 'R1']);
    assert.deepEqual(plan.segments[3].placed, ['L1', 'L2', 'R1']);
    assert.deepEqual(plan.placement.L2, [[0, 9600], [12960, 24960]]);
    // 恢复点正是 R0 的声音自然结束帧（免费），不是另一次抢断。
    assert.equal(plan.segments[3].start, 12960);
    assert.equal(plan.steals.some(s => s.frame === 12960), false);
    assert.equal(plan.weighted, 344640);
  });

  // 3) 限额放宽到 2：在 R0 松键兼重点区间边界帧（12000）可再用一次抢断，
  //    把 L2 提前 960 帧恢复（W 增加 1*960），暴力交叉验证仍为全局最优；
  //    而限额 1 时只能等到 R0 自然结束帧 12960 免费恢复。
  step('looser-limit-allows-keyoff-swap', () => {
    const plan1 = expectOptimal(handsTrial(), 1);
    assert.equal(plan1.stealCount, 1);
    assert.equal(plan1.segments[3].start, 12960);
    const plan2 = expectOptimal(handsTrial(), 2);
    assert.equal(plan2.weighted, 345600);
    assert.equal(plan2.stealCount, 2);
    assert.deepEqual(plan2.steals.map(s => [s.frame, s.strike]),
      [[9600, 'L2'], [12000, 'R0']]);
    assert.deepEqual(plan2.segments[1].placed, ['L1', 'R0', 'R1']);
    assert.deepEqual(plan2.segments[2].placed, ['L1', 'L2', 'R1']);
    assert.equal(plan2.segments[2].start, 12000);
    const score2 = loadHandsScore({...handsTrial(), stealLimit: 2});
    const full2 = renderHands(score2, plan2);
    assertFragmentIdentical(full2, renderHandsFragment(score2, plan2, 11000, 13500), 11000, 13500);
  });

  // 4) 片段试听与同签表全句 WAV 逐样值相等（主试奏，两种限额、多个区间）。
  step('fragment-matches-full-wav-samplewise', () => {
    for (const limit of [0, 1]) {
      const score = loadHandsScore({...handsTrial(), stealLimit: limit});
      const plan = planHands(score);
      const full = renderHands(score, plan);
      for (const [start, end] of [[0, 29760], [0, 9600], [9000, 14000], [9600, 12960], [12960, 24960], [24000, 29760]]) {
        const fragment = renderHandsFragment(score, plan, start, end);
        assertFragmentIdentical(full, fragment, start, end);
      }
    }
  });

  // 5) 被撤下键击的读头/包络在静音期继续按原时间推进，恢复即原相位原包络。
  step('restored-strike-keeps-original-phase-envelope', () => {
    const score = loadHandsScore({...handsTrial(), stealLimit: 1});
    const plan = planHands(score);
    const full = renderHands(score, plan);
    const reference = standaloneTrack(score, 'L2');
    let mismatches = 0;
    for (let frame = 0; frame < score.horizon; frame += 1) {
      if (!Object.is(reference[frame], full.tracks.L2[frame])) mismatches += 1;
    }
    assert.equal(mismatches, 0, 'L2 全时间轴单声道轨迹须与连续读头参考逐样值相同');
    // 恢复区间内相位连续：恢复首帧不等于起音首帧（若错误重启会回到 attack 起点）。
    assert.ok(!Object.is(full.tracks.L2[12960], full.tracks.L2[0]));
    assert.ok(Math.abs(full.tracks.L2[12960]) > 0);
  });

  // 6) 短样本在静音中自然结束：不虚占位、不耗抢断、尾巴全零、片段一致。
  step('short-sample-ends-in-silence', () => {
    const raw = shortEndingTrial();
    const plan = expectOptimal(raw, 0);
    const score = loadHandsScore(raw);
    const ending = score.strikes[0].naturalEnd;
    assert.equal(ending, 192);
    assert.equal(plan.stealCount, 0);
    assert.deepEqual(plan.steals, []);
    assert.deepEqual(plan.segments[0].placed, ['S1']);
    assert.deepEqual(plan.segments[1].placed, []);
    const full = renderHands(score, plan);
    for (let frame = ending + 8; frame < full.left.length; frame += 1) {
      assert.equal(full.left[frame], 0, `静音尾巴左声道第 ${frame} 帧须为 0`);
      assert.equal(full.right[frame], 0, `静音尾巴右声道第 ${frame} 帧须为 0`);
    }
    const trace = renderHandsScore(raw).trace;
    const row = trace.find(r => r.note === 'S1');
    assert.equal(row.exit, ending);
    assert.equal(row.reason, '自然结束');
    for (const [start, end] of [[0, ending], [60, 300], [ending, 260], [2000, 3840]]) {
      const fragment = renderHandsFragment(score, plan, start, end);
      assertFragmentIdentical(full, fragment, start, end);
    }
  });

  // 7) 自然结束恰逢右手入位：同一帧免费交接，无双重占位、无抢断。
  step('natural-end-coincides-with-right-entry', () => {
    const raw = naturalEntryTrial();
    const plan = expectOptimal(raw, 0);
    const score = loadHandsScore(raw);
    assert.equal(score.strikes[0].naturalEnd, 1200);
    assert.equal(score.strikes[1].on, 1200);
    assert.equal(plan.stealCount, 0);
    assert.deepEqual(plan.steals, []);
    assert.deepEqual(plan.segments[1].placed, ['E1']);
    assert.deepEqual(plan.segments[2].placed, ['R1']);
    const full = renderHands(score, plan);
    assert.equal(full.tracks.E1[1200], 0, '自然结束帧 E1 不再读样');
    assert.ok(full.tracks.R1[1248] !== 0, '右手入位后应正常发声');
    const trace = renderHandsScore(raw).trace;
    assert.equal(trace.find(r => r.note === 'E1').reason, '自然结束');
    assert.equal(trace.find(r => r.note === 'R1').start, 1200);
    for (const [start, end] of [[0, 1200], [1000, 1400], [1200, 2000]]) {
      const fragment = renderHandsFragment(score, plan, start, end);
      assertFragmentIdentical(full, fragment, start, end);
    }
  });

  // 8) 无解：报最早无法满足累计硬要求的帧（第 400 帧 / 50ms，4 必保 > 3 位）。
  step('infeasible-reports-earliest-hard-frame', () => {
    const plan = planHands(loadHandsScore(infeasibleTrial()));
    assert.equal(plan.ok, false);
    assert.equal(plan.frame, 400);
    assert.equal(plan.atMs, 50);
    assert.equal(plan.demand, 4);
    assert.throws(() => renderHandsScore(infeasibleTrial()), /第 400 帧/);
  });

  // 9) 平手裁决：W 与 C 相同，按最早差异帧与靠前谱序让 A 在位。
  step('tiebreak-earlier-score-order-wins', () => {
    const plan = expectOptimal(tiebreakTrial(), 5);
    assert.equal(plan.slots, 1);
    assert.deepEqual(plan.segments.map(s => s.placed), [['A'], ['A']]);
    assert.equal(plan.weighted, 56000);
    assert.equal(plan.stealCount, 0);
  });

  // 10) 签表可序列化（供声部 JSON / 片段试听共用同一签表），并经 renderScore 入口。
  step('schedule-serializable-and-entry-wired', () => {
    const output = renderScore({...handsTrial(), stealLimit: 1});
    assert.equal(output.hands.ok, true);
    assert.equal(output.left.length, 29760);
    JSON.stringify(output.schedule);
    const parsed = JSON.parse(JSON.stringify(output.schedule));
    assert.equal(parsed.stealCount, 1);
    assert.equal(parsed.segments.length, 7);
  });

  // 11) 输入校验：重复身份、未知重点目标、无键域覆盖均拒绝。
  step('input-validation', () => {
    assert.throws(() => loadHandsScore({...handsTrial(), strikes: [handsTrial().strikes[0], handsTrial().strikes[0]]}), /键击身份重复/);
    assert.throws(() => planHands({...handsTrial(), emphasis: [{id: 'x', strike: 'NOPE', start: 0, end: 100, weight: 1}]}), /不存在的键击/);
    const noRegion = {...handsTrial(), strikes: [{id: 'Z', hand: 'L', at: 0, length: 100, key: 1, velocity: 70}]};
    assert.throws(() => loadHandsScore(noRegion), /无键域覆盖/);
  });

  console.log(`hands: ${passed} 组断言全部通过`);
  return passed;
}

const invokedDirectly = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invokedDirectly) {
  try {
    runHandsCheck();
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
  }
}

export {runHandsCheck, bruteBest};
