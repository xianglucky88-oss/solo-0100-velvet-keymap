import {integer, number, list, requireValue} from '../core/validation.js';

function frames(value, rate, label, maxMs = 5000) {
  const ms = integer(value, 0, maxMs, label);
  return Math.round(ms * rate / 1000);
}

function span(input, rate, label) {
  requireValue(Array.isArray(input) && input.length === 2, `${label}须给出起止毫秒`);
  const start = frames(input[0], rate, `${label}起点`, 600000);
  const end = frames(input[1], rate, `${label}终点`, 600000);
  requireValue(end > start, `${label}终点须晚于起点`);
  return [start, end];
}

// 成组共鸣配置：每对不同音高各自的循环来料时长与释音时长。
export function loadResonance(input = {}, rate) {
  const pairs = new Map();
  for (const row of list(input.pairs ?? [], 0, 32, '共鸣对')) {
    const a = integer(row.a, 0, 127, '共鸣音高');
    const b = integer(row.b, 0, 127, '共鸣音高');
    requireValue(a !== b, '共鸣对须为两个不同音高');
    const key = pairKey(a, b);
    requireValue(!pairs.has(key), '共鸣对重复，同音高组合只允许一条');
    pairs.set(key, {
      a: Math.min(a, b),
      b: Math.max(a, b),
      onsetMs: integer(row.onset ?? 8, 0, 500, '来料毫秒'),
      loopMs: integer(row.loop ?? 60, 1, 2000, '循环来料毫秒'),
      releaseMs: integer(row.release ?? 140, 0, 1200, '释音毫秒'),
      onset: frames(row.onset ?? 8, rate, '来料毫秒', 500),
      loop: frames(row.loop ?? 60, rate, '循环来料毫秒', 2000),
      release: frames(row.release ?? 140, rate, '释音毫秒', 1200),
      gain: number(row.gain ?? 0.5, 0, 1, '共鸣增益'),
      pan: number(row.pan ?? 0, -1, 1, '共鸣声像'),
      bounds: row.bounds ? loadBounds(row.bounds) : null
    });
  }
  const continuity = (input.continuity ?? []).map((row, i) => {
    const range = span(row.interval, rate, '连续成组区间');
    return {
      interval: range,
      pair: row.pair == null ? null : normPair(row.pair, `连续区间 ${i + 1}`)
    };
  });
  const protectedZones = (input.protected ?? []).map((row, i) => ({
    interval: span(row.interval, rate, `必保区 ${i + 1}`),
    key: row.key == null ? null : integer(row.key, 0, 127, '必保音高')
  }));
  return {pairs, continuity, protectedZones};
}

function loadBounds(row) {
  requireValue(Array.isArray(row.left) && row.left.length === 2 &&
    Array.isArray(row.right) && row.right.length === 2, '声道样值范围须分别给出左右的上下界');
  const check = (channel, label) => {
    const lo = number(channel[0], -1, 1, `${label}下界`);
    const hi = number(channel[1], -1, 1, `${label}上界`);
    requireValue(lo <= hi, `${label}下界不得高于上界`);
    return [lo, hi];
  };
  return {left: check(row.left, '左声道样值'), right: check(row.right, '右声道样值')};
}

export function pairKey(a, b) {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

function normPair(pair, label) {
  requireValue(Array.isArray(pair) && pair.length === 2, `${label}须给出两个音高`);
  const a = integer(pair[0], 0, 127, '共鸣音高');
  const b = integer(pair[1], 0, 127, '共鸣音高');
  requireValue(a !== b, `${label}须为不同音高`);
  return pairKey(a, b);
}
