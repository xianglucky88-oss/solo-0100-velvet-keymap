#!/usr/bin/env node
// 弦样键盘 · 整谱往返循环剪辑交付 CLI。
//
// 用法：
//   node tools/roundtrip.js <workorder.json> [--outdir DIR] [--name BASE]
//
// 工单 JSON 见 domain/roundtrip-fixtures.js 的 canonicalWorkOrder 与
// ROUNDTRIP.md。recordings[].file 相对工单文件所在目录解析（绝对路径亦可）。
// 成功：写 <outdir>/<name>.wav（标准 cue）与 <name>.report.json，退出 0。
// 冲突：写 <name>.conflict.json，退出 2，绝不写/覆盖 WAV（旧试奏保留）。
// 输入/装载错误：打印错误，退出 1。

import {readFile, writeFile, mkdir} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {dirname, resolve, isAbsolute, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createRecordingCatalog} from '../domain/wav-material.js';
import {deliverRoundtrip} from '../domain/roundtrip-render.js';
import {encodeCuedWave} from '../domain/cued-wave.js';

const args = process.argv.slice(2);
if (args.includes('--help') || args.includes('-h') || args.length === 0) {
  console.log('用法: node tools/roundtrip.js <workorder.json> [--outdir DIR] [--name BASE]');
  console.log('      node tools/roundtrip.js --selftest   # 运行题目指定场景的端到端验收');
  process.exit(args.length === 0 ? 1 : 0);
}
if (args[0] === '--selftest') {
  const {roundtripAcceptance} = await import('./roundtrip-check.js');
  try {
    const summary = await roundtripAcceptance();
    console.log(`\n往返自检全部通过；产物目录 ${summary.outDir}`);
    process.exit(0);
  } catch (error) {
    console.error('\n往返自检失败：');
    console.error(error);
    process.exit(1);
  }
}
const woPath = resolve(args[0]);
let outdir = null;
let name = null;
for (let i = 1; i < args.length; i += 1) {
  if (args[i] === '--outdir') outdir = args[++i];
  else if (args[i] === '--name') name = args[++i];
  else throw new Error(`未知参数 ${args[i]}`);
}
const base = name ?? 'roundtrip-delivery';
const outputDir = resolve(outdir ?? dirname(woPath));

function jsonReplacer(_key, value) {
  return value instanceof Float32Array ? Array.from(value) : value;
}

async function main() {
  const workOrder = JSON.parse(await readFile(woPath, 'utf8'));
  const catalog = createRecordingCatalog();
  const woDir = dirname(woPath);
  for (const row of workOrder.recordings ?? []) {
    if (!row.file) throw new Error(`录音 ${row.id} 缺少 file 路径`);
    const file = isAbsolute(row.file) ? row.file : resolve(woDir, row.file);
    if (!existsSync(file)) throw new Error(`录音 ${row.id} 文件不存在：${file}`);
    const bytes = await readFile(file);
    const result = catalog.load(row.id, bytes);
    if (!result.ok) throw result.error;
  }
  const delivery = deliverRoundtrip(workOrder, catalog);
  await mkdir(outputDir, {recursive: true});

  if (delivery.status === 'conflict') {
    const conflictPath = join(outputDir, `${base}.conflict.json`);
    const report = {
      status: 'conflict',
      reason: delivery.reason,
      workOrder: {rate: delivery.work.rate, maximum: delivery.work.maximum},
      constraints: delivery.work.constraints,
      evaluated: delivery.evaluated.map((item) => ({
        idSequence: item.idSequence,
        assignment: item.assignment,
        clips: item.clips,
        ok: item.ok,
        failures: item.failures,
      })),
      catalogFailures: catalog.failures,
    };
    await writeFile(conflictPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
    console.error(`冲突：${delivery.reason}；证据已写 ${conflictPath}`);
    process.exitCode = 2;
    return;
  }

  const wav = encodeCuedWave({samples: delivery.render.frames, rate: delivery.render.rate, cues: delivery.render.cues});
  const wavPath = join(outputDir, `${base}.wav`);
  await writeFile(wavPath, wav);
  const report = {
    status: 'selected',
    mode: delivery.mode,
    idSequence: delivery.idSequence,
    assignment: delivery.assignment,
    rate: delivery.render.rate,
    frames: delivery.render.length,
    wav: wavPath,
    cues: delivery.render.cues,
    trace: delivery.render.trace.map((row) => ({
      note: row.note, key: row.key, start: row.start, sample: row.sample,
      loopId: row.loopId, cueFrame: row.cueFrame, reachedTail: row.reachedTail,
      exit: row.exit, reason: row.reason,
    })),
    metrics: delivery.render.metrics,
    catalogFailures: catalog.failures,
  };
  const reportPath = join(outputDir, `${base}.report.json`);
  await writeFile(reportPath, `${JSON.stringify(report, jsonReplacer, 2)}\n`, 'utf8');
  console.log(JSON.stringify({
    status: 'selected',
    idSequence: delivery.idSequence,
    wav: wavPath,
    report: reportPath,
    cues: delivery.render.cues.map((cue) => ({part: cue.partId, loop: cue.loopId, frame: cue.frame})),
  }, null, 2));
}

main().catch((error) => {
  console.error(`交付失败：${error.message}`);
  process.exit(1);
});
