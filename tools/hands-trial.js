import {mkdir, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';

import {handsTrial, shortEndingTrial, naturalEntryTrial} from '../domain/hands-demo.js';
import {loadHandsScore} from '../domain/hands-score.js';
import {planHands} from '../domain/hands-budget.js';
import {renderHands, renderHandsFragment} from '../domain/hands-mix.js';
import {encodeWave} from '../domain/wave.js';

const outputDir = join(tmpdir(), 'hands-trial');
await mkdir(outputDir, {recursive: true});

function ms(frame, rate) {
  return (frame * 1000 / rate).toFixed(1).padStart(7);
}

function printTable(title, plan) {
  console.log(`\n${title}`);
  console.log(`  总位 ${plan.slots} · 保底 ${JSON.stringify(plan.guarantees)} · 抢断限额 ${plan.stealLimit ?? '不限'}`);
  console.log(`  加权重点获位帧和 W=${plan.weighted} · 抢断 C=${plan.stealCount}`);
  console.log('  区间(ms)            段长帧  在位键击                段加权');
  for (const s of plan.segments) {
    const range = `${ms(s.start, plan.rate)}–${ms(s.end, plan.rate)}`;
    console.log(`  ${range}  ${String(s.length).padStart(6)}  ${s.placed.join(',').padEnd(22)}  ${s.weight}`);
  }
  for (const steal of plan.steals) {
    console.log(`  抢断: 第 ${steal.frame} 帧 (${ms(steal.frame, plan.rate)} ms) 撤下 ${steal.hand} 手 ${steal.strike}`);
  }
}

function checkFragment(name, full, fragment, start, end) {
  for (let i = 0; i < end - start; i += 1) {
    if (!Object.is(fragment.left[i], full.left[start + i]) || !Object.is(fragment.right[i], full.right[start + i])) {
      throw new Error(`${name}: 片段样值与全句不一致 @${start + i}`);
    }
  }
  const a = Buffer.from(encodeWave(full)).subarray(44 + start * 4, 44 + end * 4);
  const b = Buffer.from(encodeWave(fragment)).subarray(44);
  if (!a.equals(b)) throw new Error(`${name}: 片段 WAV 数据与全句区间不一致`);
  console.log(`  片段核对 ${name}: ${start}–${end} 帧逐样值/WAV 字节一致`);
}

async function writeWav(name, wav) {
  const path = join(outputDir, name);
  await writeFile(path, wav);
  console.log(`  写出 ${path} (${wav.length} 字节)`);
}

// 主试奏：零抢断 vs 一次抢断。
for (const limit of [0, 1]) {
  const input = {...handsTrial(), stealLimit: limit};
  const score = loadHandsScore(input);
  const plan = planHands(score);
  if (!plan.ok) throw new Error(`限额 ${limit} 无解：第 ${plan.frame} 帧`);
  printTable(`主试奏 · 抢断限额 ${limit}`, plan);
  const full = renderHands(score, plan);
  await writeWav(`hands-k${limit}-full.wav`, encodeWave(full));
  const window = [9000, 14000]; // 1125–1750ms，跨过 R1 入位、L2 被撤与恢复
  const fragment = renderHandsFragment(score, plan, window[0], window[1]);
  checkFragment(`k${limit}-restore-window`, full, fragment, window[0], window[1]);
  await writeWav(`hands-k${limit}-fragment-${window[0]}-${window[1]}.wav`, encodeWave(fragment));
}

// 短样本静音中自然结束。
{
  const score = loadHandsScore(shortEndingTrial());
  const plan = planHands(score);
  printTable('旁验一 · 短样本静音中结束', plan);
  const full = renderHands(score, plan);
  await writeWav('short-ending-full.wav', encodeWave(full));
  const fragment = renderHandsFragment(score, plan, 60, 300);
  checkFragment('short-ending', full, fragment, 60, 300);
  await writeWav('short-ending-fragment-60-300.wav', encodeWave(fragment));
}

// 自然结束恰逢右手入位。
{
  const score = loadHandsScore(naturalEntryTrial());
  const plan = planHands(score);
  printTable('旁验二 · 自然结束恰逢右手入位（第 1200 帧）', plan);
  const full = renderHands(score, plan);
  await writeWav('natural-entry-full.wav', encodeWave(full));
  const fragment = renderHandsFragment(score, plan, 1000, 1400);
  checkFragment('natural-entry', full, fragment, 1000, 1400);
  await writeWav('natural-entry-fragment-1000-1400.wav', encodeWave(fragment));
}

console.log(`\n试奏完成，试听产物目录：${outputDir}`);
