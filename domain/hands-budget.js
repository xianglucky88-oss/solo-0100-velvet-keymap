import {loadHandsScore, guaranteeFor} from './hands-score.js';

// 双手共用复音位的签表规划器。
//
// 时间轴被“可重新分配帧”切成段：起键、松键、重点区间边界、声音自然结束。
// 段内哪些键击在位保持不变；每段枚举满足下列硬约束的在位子集：
//   1. 在位键击总数 ≤ 总位 slots；
//   2. 每手在帧内的在位数 ≥ min(保底设定, 该手仍可播键击数)；
//   3. required 重点区间覆盖的键击逐帧在位。
// 跨段撤下一枚仍可播（naturalEnd 晚于边界帧）的键击计一次抢断；
// 恰在自然结束帧离开不计抢断。
//
// 在全句抢断限额 K 下，按字典序优化完整签表：
//   加权重点获位帧和 W 最大 → 抢断数 C 最小 →
//   按 (帧升序, 谱序升序) 展开的在位位向量字典序最大（最早差异帧上靠前谱序优先在位）。
// 实例规模很小（试奏为数枚键击、数个事件段），采用“分层 DP 求 (W*,C*) +
// 记忆化可达性 + 逐段字典序贪心”的精确算法，不依赖启发式。

const bit = (index, total) => 1n << BigInt(total - 1 - index);

export function buildTimeline(score) {
  const {strikes, emphasis, horizon} = score;
  const eventSet = new Set([0, horizon]);
  for (const strike of strikes) {
    eventSet.add(strike.on);
    eventSet.add(strike.off);
    eventSet.add(strike.naturalEnd);
  }
  for (const zone of emphasis) {
    eventSet.add(zone.zs);
    eventSet.add(zone.ze);
  }
  const events = [...eventSet].filter(frame => frame >= 0 && frame <= horizon).sort((a, b) => a - b);
  const segments = [];
  for (let k = 0; k < events.length - 1; k += 1) {
    const start = events[k];
    const end = events[k + 1];
    if (end <= start) continue;
    const alive = strikes.filter(s => s.on <= start && s.naturalEnd > start);
    // 区间边界都在事件集合中，故每个段要么被重点区间完整覆盖，要么不相交。
    const zones = emphasis.filter(z => z.zs <= start && end <= z.ze);
    segments.push({index: segments.length, start, end, length: end - start, alive, zones});
  }
  return {events, segments};
}

function handNames(score) {
  return [...new Set([...Object.keys(score.guaranteeMap), ...score.strikes.map(s => s.hand)])];
}

// 逐帧（此处等价于逐事件段）检查累计硬要求，返回最早无法满足的帧。
export function findHardFailure(score, timeline) {
  for (const segment of timeline.segments) {
    const pinned = new Map();
    for (const zone of segment.zones) {
      if (zone.required) pinned.set(zone.strike.index, zone.strike);
    }
    for (const strike of pinned.values()) {
      if (!segment.alive.includes(strike)) {
        return {ok: false, reason: 'hard-pin-unplayable', frame: segment.start,
          strike: strike.id, detail: `必保键击 ${strike.id} 在第 ${segment.start} 帧不在可播区间`};
      }
    }
    let demand = 0;
    const byHand = {};
    for (const hand of handNames(score)) {
      const aliveCount = segment.alive.filter(s => s.hand === hand).length;
      const floor = Math.min(guaranteeFor(score, hand), aliveCount);
      const pinnedCount = [...pinned.values()].filter(s => s.hand === hand).length;
      const need = Math.max(floor, pinnedCount);
      byHand[hand] = {floor, pinned: pinnedCount, need};
      demand += need;
    }
    if (demand > score.slots) {
      return {ok: false, reason: 'hard-demand-overflow', frame: segment.start,
        demand, slots: score.slots, byHand,
        detail: `第 ${segment.start} 帧累计硬要求 ${demand} 位超过总位 ${score.slots}`};
    }
  }
  return null;
}

// 枚举一个段内全部可行在位子集。members 为谱序下标（按升序），bits 为
// 以谱序为高位的 BigInt 位向量，w 为该段贡献的加权重点帧和。
export function enumerateOptions(score, segment) {
  const total = score.strikes.length;
  const pins = new Set(segment.zones.filter(z => z.required).map(z => z.strike.index));
  const floors = {};
  for (const hand of handNames(score)) {
    floors[hand] = Math.min(guaranteeFor(score, hand), segment.alive.filter(s => s.hand === hand).length);
  }
  const options = [];
  const chosen = [];
  const evaluate = () => {
    const memberSet = new Set(chosen);
    for (const [hand, floor] of Object.entries(floors)) {
      const count = chosen.filter(i => score.strikes[i].hand === hand).length;
      if (count < floor) return;
    }
    for (const pin of pins) if (!memberSet.has(pin)) return;
    let weight = 0;
    for (const zone of segment.zones) {
      if (memberSet.has(zone.strike.index)) weight += zone.weight * segment.length;
    }
    let bits = 0n;
    for (const index of chosen) bits |= bit(index, total);
    options.push({members: [...chosen].sort((a, b) => a - b), bits, weight});
  };
  const walk = (from) => {
    evaluate();
    if (chosen.length >= score.slots) return;
    for (let k = from; k < segment.alive.length; k += 1) {
      chosen.push(segment.alive[k].index);
      walk(k + 1);
      chosen.pop();
    }
  };
  walk(0);
  return options;
}

// 上一段在位子集 prev 在边界帧 boundary 转入 cur 时的抢断记录。
// 自然结束帧（naturalEnd === boundary）离开免费；边界帧之后仍可播才算抢断。
export function transitionSteals(score, prev, cur, boundary) {
  const records = [];
  for (const index of prev.members) {
    if ((cur.bits & bit(index, score.strikes.length)) !== 0n) continue;
    const strike = score.strikes[index];
    if (strike.on <= boundary && strike.naturalEnd > boundary) records.push(strike);
  }
  return records;
}

function frameMs(score, frame) {
  return frame * 1000 / score.rate;
}

export function planHands(input) {
  const score = input?.normalized === true ? input : loadHandsScore(input);
  const timeline = buildTimeline(score);
  const hardFailure = findHardFailure(score, timeline);
  if (hardFailure) {
    return {...hardFailure, atMs: frameMs(score, hardFailure.frame), rate: score.rate};
  }

  const segments = timeline.segments;
  const optionSets = segments.map(segment => enumerateOptions(score, segment));
  if (optionSets.some(options => options.length === 0)) {
    // 静态硬检查通过却没有可行子集，理论上不会发生；保留明确失败。
    const index = optionSets.findIndex(options => options.length === 0);
    return {ok: false, reason: 'no-feasible-segment', frame: segments[index].start,
      atMs: frameMs(score, segments[index].start), rate: score.rate};
  }

  const limit = score.stealLimit; // null 表示不限

  // 阶段 A：分层 DP。dp[s][j] = Map(累计抢断数 c -> 该前缀最大 W)。
  let dp = optionSets[0].map(option => new Map([[0, option.weight]]));
  for (let s = 1; s < segments.length; s += 1) {
    const next = optionSets[s].map(() => new Map());
    const boundary = segments[s].start;
    for (let j = 0; j < optionSets[s].length; j += 1) {
      const current = optionSets[s][j];
      for (let p = 0; p < optionSets[s - 1].length; p += 1) {
        const previous = optionSets[s - 1][p];
        const added = transitionSteals(score, previous, current, boundary).length;
        for (const [used, prefixWeight] of dp[p]) {
          const usedNow = used + added;
          if (limit !== null && usedNow > limit) continue;
          const candidate = prefixWeight + current.weight;
          const existing = next[j].get(usedNow);
          if (existing === undefined || candidate > existing) next[j].set(usedNow, candidate);
        }
      }
    }
    dp = next;
  }

  let bestWeight = -1;
  let bestSteals = Number.POSITIVE_INFINITY;
  for (const layer of dp) {
    for (const [used, weight] of layer) {
      if (weight > bestWeight || (weight === bestWeight && used < bestSteals)) {
        bestWeight = weight;
        bestSteals = used;
      }
    }
  }
  if (bestWeight < 0) {
    return {ok: false, reason: 'steal-limit-exceeded', frame: 0, atMs: 0, rate: score.rate,
      stealLimit: limit, detail: `抢断限额 ${limit} 内不存在满足硬要求的签表`};
  }

  // 阶段 B：在恰好达到 (bestWeight, bestSteals) 的签表中，
  // 用记忆化可达性逐段贪心出字典序最大的在位位向量。
  const count = segments.length;
  const memo = new Map();
  const canFinish = (s, previousOption, needWeight, needSteals) => {
    if (needWeight === 0 && needSteals === 0 && s === count) return true;
    if (s >= count || needWeight < 0 || needSteals < 0) return false;
    const key = `${s}|${previousOption}|${needWeight}|${needSteals}`;
    if (memo.has(key)) return memo.get(key);
    const boundary = s === 0 ? 0 : segments[s].start;
    for (let j = 0; j < optionSets[s].length; j += 1) {
      const option = optionSets[s][j];
      const added = s === 0 ? 0
        : transitionSteals(score, optionSets[s - 1][previousOption], option, boundary).length;
      if (option.weight <= needWeight && added <= needSteals
          && canFinish(s + 1, j, needWeight - option.weight, needSteals - added)) {
        memo.set(key, true);
        return true;
      }
    }
    memo.set(key, false);
    return false;
  };

  const chosen = [];
  let weightAcc = 0;
  let stealsAcc = 0;
  let previousOption = null;
  for (let s = 0; s < count; s += 1) {
    // 段内位向量按谱序高位编码；bits 降序即“最早差异谱序优先在位”。
    const ranked = optionSets[s].map((_, j) => j)
      .sort((a, b) => (optionSets[s][b].bits > optionSets[s][a].bits ? 1 : -1));
    let picked = -1;
    for (const j of ranked) {
      const option = optionSets[s][j];
      const added = s === 0 ? 0
        : transitionSteals(score, optionSets[s - 1][previousOption], option, segments[s].start).length;
      const remainWeight = bestWeight - weightAcc - option.weight;
      const remainSteals = bestSteals - stealsAcc - added;
      if (remainWeight < 0 || remainSteals < 0) continue;
      if (canFinish(s + 1, j, remainWeight, remainSteals)) {
        picked = j;
        break;
      }
    }
    if (picked < 0) throw new Error('双手签表重建失败：最优解不可达');
    chosen.push(picked);
    weightAcc += optionSets[s][picked].weight;
    stealsAcc += s === 0 ? 0
      : transitionSteals(score, optionSets[s - 1][previousOption], optionSets[s][picked], segments[s].start).length;
    previousOption = picked;
  }

  const segmentTable = segments.map((segment, k) => {
    const option = optionSets[k][chosen[k]];
    return {
      index: k,
      start: segment.start,
      end: segment.end,
      length: segment.length,
      startMs: frameMs(score, segment.start),
      endMs: frameMs(score, segment.end),
      alive: segment.alive.map(strike => strike.id),
      placed: option.members.map(index => score.strikes[index].id),
      weight: option.weight,
    };
  });

  const steals = [];
  for (let s = 1; s < count; s += 1) {
    const records = transitionSteals(
      score, optionSets[s - 1][chosen[s - 1]], optionSets[s][chosen[s]], segments[s].start);
    for (const strike of records) {
      steals.push({frame: segments[s].start, atMs: frameMs(score, segments[s].start),
        strike: strike.id, hand: strike.hand, order: strike.index});
    }
  }

  const placement = {};
  for (const strike of score.strikes) placement[strike.id] = [];
  for (const row of segmentTable) {
    for (const id of row.placed) {
      const episodes = placement[id];
      const last = episodes[episodes.length - 1];
      if (last && last[1] === row.start) last[1] = row.end;
      else episodes.push([row.start, row.end]);
    }
  }

  return {
    ok: true,
    rate: score.rate,
    slots: score.slots,
    horizon: score.horizon,
    guarantees: {...score.guaranteeMap},
    stealLimit: score.stealLimit,
    weighted: bestWeight,
    stealCount: bestSteals,
    events: timeline.events.map(frame => ({frame, atMs: frameMs(score, frame)})),
    segments: segmentTable,
    steals,
    placement,
    objective: 'weighted-emphasis-frames desc; steals asc; earliest-frame score-order presence lex max',
  };
}
