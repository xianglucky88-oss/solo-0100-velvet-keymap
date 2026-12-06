import {integer, list, requireValue, text} from '../core/validation.js';
import {loadSamples} from './samples.js';
import {regions} from './regions.js';
import {pickRegion} from './mapping.js';
import {envelope} from './envelope.js';
import {makeVoice, readVoice, voiceEnded} from './voice.js';

// 双手练习谱的归一化：把毫秒时间换算为输出帧，载入采样/键区，
// 并按与正式混音完全相同的读头模型预演每枚键击的“声音自然结束帧”。
//
// 键击身份 = 原谱次序（strikes 数组下标，即谱序）+ 手别 + 素材 id。
// 读头在静音（未分到复音位）时也由 hands-mix 每帧推进，因此这里算出的
// naturalEnd 只描述原时间线上声音自然消亡的位置，与是否在位无关。

const FRAME_MS = 1000;

export function msToFrame(ms, rate) {
  return Math.round(ms * rate / FRAME_MS);
}

function normalizeGuarantees(input, slots) {
  const map = {};
  const raw = input.hands ?? input.guarantees ?? {};
  if (Array.isArray(raw)) {
    for (const row of raw) {
      const hand = text(row?.hand, '手别');
      const guarantee = integer(row?.guarantee, 0, slots, `手别 ${hand} 的保底位数`);
      requireValue(!Object.hasOwn(map, hand), `手别 ${hand} 的保底重复`);
      map[hand] = guarantee;
    }
  } else if (raw && typeof raw === 'object') {
    for (const [hand, value] of Object.entries(raw)) {
      requireValue(typeof hand === 'string' && hand.trim().length > 0 && hand.length <= 8, '手别须为 1 至 8 字符');
      map[hand] = integer(value, 0, slots, `手别 ${hand} 的保底位数`);
    }
  } else {
    throw new Error('每手保底配置 hands 须为对象或数组');
  }
  return map;
}

// 用真实 voice 原语空跑读头，得到首帧 voiceEnded 为真的帧号（半开区间终点）。
function computeNaturalEnd(strike, rate) {
  const voice = makeVoice(strike.note, strike.region, rate);
  let frame = strike.on;
  const ceiling = strike.deadline + rate * 60;
  while (frame < ceiling) {
    if (voiceEnded(voice, frame)) return frame;
    readVoice(voice, frame);
    frame += 1;
  }
  return strike.deadline;
}

export function loadHandsScore(input) {
  requireValue(input?.version === 1, '素材版本须为 1');
  const rate = integer(input.rate, 8000, 48000, '输出采样率');
  const slots = integer(input.maximum ?? input.slots, 1, 12, '复音位');
  const guaranteeMap = normalizeGuarantees(input, slots);
  const stealLimit = input.stealLimit === null || input.stealLimit === undefined
    ? null
    : integer(input.stealLimit, 0, 100000, '全句抢断限额');

  const bank = loadSamples(input.samples);
  const regionBank = regions(input.regions, bank);

  const rawStrikes = list(input.strikes, 1, 48, '双手键击');
  const ids = new Set();
  const strikes = rawStrikes.map((row, index) => {
    const hand = text(row.hand, `第 ${index + 1} 枚键击的手别`);
    const id = typeof row.id === 'string' && row.id.trim() ? text(row.id, '键击身份') : `${hand}#${index}`;
    requireValue(!ids.has(id), `键击身份重复：${id}`);
    ids.add(id);
    const at = integer(row.at, 0, 60000, `键击 ${id} 起拍毫秒`);
    const length = integer(row.length, 10, 60000, `键击 ${id} 音长毫秒`);
    const key = integer(row.key, 0, 127, `键击 ${id} 音高`);
    const velocity = integer(row.velocity ?? 90, 1, 127, `键击 ${id} 力度`);
    const region = pickRegion(regionBank, {key, velocity});
    requireValue(Boolean(region), `键击 ${id} 无键域覆盖`);
    const on = msToFrame(at, rate);
    const off = msToFrame(at + length, rate);
    const env = envelope(region.envelope, rate);
    const releaseFrames = env.release;
    const deadline = off + releaseFrames;
    const strike = {
      index, id, hand, atMs: at, lengthMs: length, key, velocity,
      on, off, releaseFrames, deadline, region,
      note: {id: index, start: on, end: off, key, velocity},
    };
    strike.naturalEnd = computeNaturalEnd(strike, rate);
    requireValue(strike.naturalEnd > on, `键击 ${id} 的样本在起键帧前已结束`);
    return strike;
  });

  const horizon = Math.max(...strikes.map(s => s.deadline));

  const rawEmphasis = Array.isArray(input.emphasis) ? input.emphasis : [];
  list(rawEmphasis, 0, 64, '重点区间');
  const emphasis = rawEmphasis.map((row, index) => {
    const id = typeof row.id === 'string' && row.id.trim() ? text(row.id, '重点区间身份') : `E${index}`;
    const targetId = text(row.strike, `重点区间 ${id} 指向的键击`);
    const target = strikes.find(s => s.id === targetId);
    requireValue(Boolean(target), `重点区间 ${id} 指向不存在的键击 ${targetId}`);
    const startMs = integer(row.start, 0, 120000, `重点区间 ${id} 起点毫秒`);
    const endMs = integer(row.end, startMs + 1, 120000, `重点区间 ${id} 终点毫秒`);
    const weight = integer(row.weight, 1, 100000, `重点区间 ${id} 整数权重`);
    const required = row.required === true;
    const zs = msToFrame(startMs, rate);
    const ze = msToFrame(endMs, rate);
    requireValue(ze > zs, `重点区间 ${id} 换算后没有覆盖帧`);
    requireValue(ze <= horizon, `重点区间 ${id} 超出全句时间范围`);
    return {id, strike: target, startMs, endMs, zs, ze, weight, required};
  });

  return {
    normalized: true,
    version: 1,
    rate,
    slots,
    guaranteeMap,
    stealLimit,
    strikes,
    emphasis,
    horizon,
  };
}

export function guaranteeFor(score, hand) {
  return score.guaranteeMap[hand] ?? 0;
}
