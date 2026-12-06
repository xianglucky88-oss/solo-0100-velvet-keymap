// 往返循环交付的可重跑验收（`npm run check -- roundtrip` 或
// `node tools/roundtrip-check.js`）。
// 所有断言对应工单末尾的验收要求，并把夹具、交付 WAV、报告写到
// roundtrip-out/，再用本文件内独立的最小 RIFF 解析器回读实际字节。

import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdir, writeFile, readFile} from 'node:fs/promises';
import {resolve, dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';

import {createRecordingCatalog, parseWav, loadWavRecording} from '../domain/wav-material.js';
import {validateWorkOrder, planAssignment} from '../domain/roundtrip-score.js';
import {deliverRoundtrip, renderSelection} from '../domain/roundtrip-render.js';
import {encodeCuedWave} from '../domain/cued-wave.js';
import {simulateHeldPath, rtRead} from '../domain/roundtrip-loop.js';
import {
  buildCanonicalFixtures,
  buildFixtureWav,
  canonicalSampleArray,
  canonicalWorkOrder,
  canonicalSoloWorkOrder,
  CANONICAL_LOOPS,
  CANONICAL_RATE,
} from '../domain/roundtrip-fixtures.js';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const outDir = join(root, 'roundtrip-out');
const fixtureDir = join(outDir, 'fixtures');
const workDir = join(outDir, 'work');
const deliveryDir = join(outDir, 'delivery');
const probeDir = join(outDir, 'probes');
const cliPath = join(root, 'tools', 'roundtrip.js');

// 独立于 domain/wav-material 的最小回读器：只按 RIFF 结构取 fmt/data/cue。
function readBackWav(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const cc = (offset) => String.fromCharCode(dv.getUint8(offset), dv.getUint8(offset + 1), dv.getUint8(offset + 2), dv.getUint8(offset + 3));
  assert.equal(cc(0), 'RIFF', '回读：RIFF 魔数');
  assert.equal(cc(8), 'WAVE', '回读：WAVE 魔数');
  const chunks = [];
  let offset = 12;
  while (offset + 8 <= u8.length) {
    const id = cc(offset);
    const size = dv.getUint32(offset + 4, true);
    const start = offset + 8;
    assert.ok(start + size <= u8.length, `回读：块 ${id} 不越界`);
    chunks.push({id, size, start});
    offset = start + size + (size & 1);
  }
  const fmt = chunks.find((c) => c.id === 'fmt ');
  const data = chunks.find((c) => c.id === 'data');
  const cue = chunks.find((c) => c.id === 'cue ');
  const channels = dv.getUint16(fmt.start + 2, true);
  const rate = dv.getUint32(fmt.start + 4, true);
  const bits = dv.getUint16(fmt.start + 14, true);
  assert.equal(channels, 1, '回读：单声道');
  assert.equal(bits, 16, '回读：PCM16');
  const frames = data.size / 2;
  const samples = new Int16Array(frames);
  for (let i = 0; i < frames; i += 1) samples[i] = dv.getInt16(data.start + i * 2, true);
  const cues = [];
  if (cue) {
    const count = dv.getUint32(cue.start, true);
    for (let k = 0; k < count; k += 1) {
      const base = cue.start + 4 + k * 24;
      cues.push({
        id: dv.getUint32(base, true),
        position: dv.getUint32(base + 4, true),
        chunk: cc(base + 8),
        chunkStart: dv.getUint32(base + 12, true),
        blockStart: dv.getUint32(base + 16, true),
        sampleOffset: dv.getUint32(base + 20, true),
      });
    }
  }
  return {rate, channels, bits, frames, samples, cues, chunks: chunks.map((c) => c.id)};
}

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

// 独立三角折叠模型（与被测状态机对照），坐标走廊 [first, last+1]。
function independentTriangle(phase, first, last) {
  const lo = first;
  const hi = last + 1;
  const span = hi - lo;
  const period = 2 * span;
  let m = ((phase - lo) % period + period) % period;
  return m <= span ? lo + m : lo + period - m;
}

export async function roundtripAcceptance() {
  await mkdir(fixtureDir, {recursive: true});
  await mkdir(workDir, {recursive: true});
  await mkdir(deliveryDir, {recursive: true});
  await mkdir(probeDir, {recursive: true});

  const fixtures = buildCanonicalFixtures();
  await writeFile(join(fixtureDir, 'A.wav'), fixtures.A.bytes);
  await writeFile(join(fixtureDir, 'B.wav'), fixtures.B.bytes);

  // --- 1. 解析来料：未知 JUNK 奇块 + 对齐字节被容忍，候选/根音/率正确 ---
  const parsedA = parseWav(fixtures.A.bytes);
  assert.deepEqual(parsedA.chunks.map((c) => c.id), ['fmt ', 'JUNK', 'smpl', 'data']);
  assert.equal(parsedA.fmt.rate, 8000);
  assert.equal(parsedA.data.frames, 256);
  assert.equal(parsedA.smpl.root, 60);
  assert.equal(parsedA.smpl.numLoops, 2);
  const catalog = createRecordingCatalog();
  assert.equal(catalog.load('A', fixtures.A.bytes).ok, true);
  assert.deepEqual(catalog.get('A').roundtrips.map((c) => [c.id, c.first, c.last]), [[1, 1, 41], [2, 1, 49]]);
  assert.equal(catalog.get('A').root, 60);
  console.log('OK roundtrip/fixture-parse');

  // --- 2. 块长度/格式/候选无效时保留已载样本 ---
  const truncatedSmpl = new Uint8Array(fixtures.A.bytes);
  new DataView(truncatedSmpl.buffer).setUint32(
    parsedA.chunks.find((c) => c.id === 'smpl').start - 8 + 4, 0xffffff, true,
  );
  const badTrunc = catalog.load('bad-trunc', truncatedSmpl);
  assert.equal(badTrunc.ok, false);
  const dupLoops = buildFixtureWav({pcm: fixtures.A.pcm, loops: [{id: 1, first: 1, last: 41, type: 1}, {id: 1, first: 1, last: 49, type: 1}]});
  assert.equal(catalog.load('bad-dup', dupLoops).ok, false);
  const noTail = buildFixtureWav({pcm: fixtures.A.pcm, loops: [{id: 9, first: 1, last: 255, type: 1}], includeJunk: false});
  assert.equal(catalog.load('bad-notail', noTail).ok, false);
  const badFormat = new Uint8Array(fixtures.A.bytes);
  const fmtChunk = parsedA.chunks.find((c) => c.id === 'fmt ');
  const fmtDv = new DataView(badFormat.buffer);
  fmtDv.setUint16(fmtChunk.start + 2, 2, true); // channels=2
  fmtDv.setUint16(fmtChunk.start + 12, 4, true); // blockAlign=4
  assert.equal(catalog.load('bad-format', badFormat).ok, false);
  // 已载的 A 始终原样保留；随后 B 正常入目录。
  assert.equal(catalog.size, 1);
  assert.equal(catalog.get('A').frames, 256);
  assert.equal(catalog.get('A').roundtrips.length, 2);
  assert.equal(catalog.failures.length, 4);
  assert.equal(catalog.load('B', fixtures.B.bytes).ok, true);
  assert.equal(catalog.size, 2);
  console.log('OK roundtrip/invalid-keeps-loaded');

  // --- 3. 四个候选的剪辑帧规划值 = 题目 cue 数值 ---
  const expectedClips = {
    'A#1': 122, 'A#2': 146, 'B#1': 138, 'B#2': 162,
  };
  for (const [key, expected] of Object.entries(expectedClips)) {
    const [recId, candText] = key.split('#');
    const candId = Number(candText);
    const at = recId === 'B' ? 2 : 0;
    const work = validateWorkOrder(canonicalSoloWorkOrder(recId, candId, {at}));
    const {clips} = planAssignment(work, catalog, {[recId]: candId});
    assert.equal(clips[`solo${recId}`].frame, expected, `${key} 剪辑帧应为 ${expected}`);
  }
  console.log('OK roundtrip/clip-frames-122-146-138-162');

  // --- 4. 工单 32 帧：联选只签 (A:1,B:2)，渲染 cue 为 122/162 ---
  const wo32 = canonicalWorkOrder(32);
  const delivery32 = deliverRoundtrip(wo32, catalog);
  assert.equal(delivery32.status, 'selected');
  assert.deepEqual(delivery32.idSequence, [1, 2]);
  assert.deepEqual(delivery32.assignment, {A: 1, B: 2});
  assert.deepEqual(delivery32.render.cues.map((c) => c.frame), [122, 162]);
  assert.deepEqual(delivery32.render.cues.map((c) => c.loopId), [1, 2]);
  assert.ok(delivery32.render.trace.every((row) => row.reason === '自然结束'));

  // 41 帧无解：最大有向差只有 40 -> 冲突并给出逐组合证据。
  const wo41 = canonicalWorkOrder(41);
  const conflict41 = deliverRoundtrip(wo41, catalog);
  assert.equal(conflict41.status, 'conflict');
  const diffs = conflict41.evaluated.map((item) => item.clips.keyB - item.clips.keyA);
  assert.deepEqual(diffs, [16, 40, -8, 16]);
  assert.ok(conflict41.evaluated[1].ok === false);
  assert.match(conflict41.evaluated[1].failures[0], /41/);
  console.log('OK roundtrip/select-32-pair-12-and-conflict-41');

  // --- 5. 写工单 JSON，走真实 CLI：32 成功出 WAV+报告；41 冲突且旧试奏保留 ---
  const wo32File = join(workDir, 'wo32.json');
  const wo41File = join(workDir, 'wo41.json');
  const wo32Files = canonicalWorkOrder(32);
  wo32Files.recordings.forEach((r) => { r.file = `../fixtures/${r.id}.wav`; });
  const wo41Files = canonicalWorkOrder(41);
  wo41Files.recordings.forEach((r) => { r.file = `../fixtures/${r.id}.wav`; });
  await writeFile(wo32File, `${JSON.stringify(wo32Files, null, 2)}\n`);
  await writeFile(wo41File, `${JSON.stringify(wo41Files, null, 2)}\n`);

  execFileSync(process.execPath, [cliPath, wo32File, '--outdir', deliveryDir, '--name', 'delivery'], {stdio: 'pipe'});
  const oldWavPath = join(deliveryDir, 'delivery.wav');
  const oldBytes = await readFile(oldWavPath);
  const oldHash = sha256(oldBytes);
  const oldReadback = readBackWav(oldBytes);
  assert.deepEqual(oldReadback.cues.map((c) => c.sampleOffset), [122, 162]);
  assert.deepEqual(oldReadback.cues.map((c) => c.id), [1, 2]);
  assert.equal(oldReadback.cues[0].chunk, 'data');
  const report32 = JSON.parse(await readFile(join(deliveryDir, 'delivery.report.json'), 'utf8'));
  assert.equal(report32.status, 'selected');
  assert.deepEqual(report32.idSequence, [1, 2]);
  assert.equal(oldReadback.frames, report32.frames);

  let cliConflict = null;
  try {
    execFileSync(process.execPath, [cliPath, wo41File, '--outdir', deliveryDir, '--name', 'delivery'], {stdio: 'pipe'});
  } catch (error) {
    cliConflict = error;
  }
  assert.ok(cliConflict, '41 帧工单 CLI 应以非零退出');
  assert.equal(cliConflict.status, 2);
  const conflictReport = JSON.parse(await readFile(join(deliveryDir, 'delivery.conflict.json'), 'utf8'));
  assert.equal(conflictReport.status, 'conflict');
  assert.equal(conflictReport.evaluated.length, 4);
  const keptBytes = await readFile(oldWavPath);
  assert.equal(sha256(keptBytes), oldHash, '冲突后旧试奏 WAV 必须原样保留');
  console.log('OK roundtrip/cli-conflict-keeps-old-audition');

  // --- 6. 四个单键探针：实际 WAV 回读 cue 数值 + 尾音逐帧对账 ---
  const probes = [
    ['A', 1, 122, 0], ['A', 2, 146, 0], ['B', 1, 138, 2], ['B', 2, 162, 2],
  ];
  for (const [recId, candId, cue, atMs] of probes) {
    const work = validateWorkOrder(canonicalSoloWorkOrder(recId, candId, {at: atMs}));
    const render = renderSelection(work, catalog, {[recId]: candId});
    const wavBytes = encodeCuedWave({samples: render.frames, rate: render.rate, cues: render.cues});
    const probePath = join(probeDir, `probe-${recId}-${candId}.wav`);
    await writeFile(probePath, wavBytes);
    const back = readBackWav(await readFile(probePath));
    assert.equal(back.cues.length, 1, `${recId}#${candId} 一个 cue`);
    assert.equal(back.cues[0].sampleOffset, cue, `${recId}#${candId} cue 帧 ${cue}`);
    assert.equal(back.cues[0].position, cue * 2);
    assert.equal(back.cues[0].chunkStart, 0);
    assert.equal(back.cues[0].blockStart, 0);

    // 独立期望：cue 帧读末帧；其后第 k 帧读源 last+k，乘线性释音增益后量化。
    const cand = CANONICAL_LOOPS.find((c) => c.id === candId);
    const pcmInt = fixtures[recId].pcm;
    const endFrame = Math.round((atMs + 10) * CANONICAL_RATE / 1000);
    const releaseFrames = Math.round(work.envelope.release * CANONICAL_RATE / 1000);
    let compared = 0;
    for (let n = cue; n < back.frames; n += 1) {
      const coord = cand.last + (n - cue);
      if (coord >= pcmInt.length) break;
      const gain = n < endFrame ? 1 : Math.max(0, 1 - (n - endFrame) / releaseFrames);
      const expected = Math.round(pcmInt[coord] * gain);
      assert.ok(Math.abs(back.samples[n] - expected) <= 1,
        `${recId}#${candId} 尾音帧 ${n}（源坐标 ${coord}）回读 ${back.samples[n]}≠期望 ${expected}`);
      compared += 1;
    }
    assert.ok(compared >= 200, `${recId}#${candId} 尾音对账帧数应充足（${compared}）`);
    // 尾音定位标记 200/201 必须能在实际 WAV 中找到（按路径换算位置）。
    const markerN = cue + (200 - cand.last);
    assert.ok(Math.abs(back.samples[markerN] - Math.round(24000 * Math.max(0, 1 - (markerN - endFrame) / releaseFrames))) <= 1);
  }
  console.log('OK roundtrip/probe-cues-and-tail-readback');

  // --- 7. 移调（非整数步长）跨多个端点：连续折叠与插值对账、折返走足距离 ---
  const transPcm = canonicalSampleArray(7);
  const transRec = loadWavRecording(buildFixtureWav({
    pcm: transPcm,
    loops: [{id: 3, first: 8, last: 48, type: 1}],
    includeJunk: false,
  }), {id: 'T'});
  assert.equal(transRec.roundtrips.length, 1);
  const transCand = transRec.roundtrips[0];
  const inc = 8000 / 8000 * 2 ** ((67 - 60) / 12); // +7 半音 ≈ 1.4983（非整数）
  const path = simulateHeldPath({cand: transCand, increment: inc, frames: 2400});
  assert.ok(path.turns.length >= 40, `应多次跨端点折返（实际 ${path.turns.length}）`);
  for (let k = 0; k < 2400; k += 1) {
    const expectedCoord = independentTriangle(8 + k * inc, transCand.first, transCand.last);
    assert.ok(Math.abs(path.coords[k] - expectedCoord) < 1e-6, `连续路径在帧 ${k} 偏离折叠模型`);
  }
  const bounds = path.turns.map((t) => t.bound);
  assert.ok(bounds.every((b, i) => b === (i % 2 === 0 ? transCand.last + 1 : transCand.first) || b === (i % 2 === 0 ? transCand.first : transCand.last)));
  // 插值公式与源 Int16 对账（取若干非整数坐标帧）。
  for (const k of [1, 2, 7, 33, 100, 500, 1377, 2399]) {
    const coord = path.coords[k];
    const i = Math.floor(coord);
    const f = coord - i;
    const expected = ((transPcm[i] + (transPcm[Math.min(i + 1, 255)] - transPcm[i]) * f) / 32768);
    // rtRead 内部使用归一化 Float32，允许极小误差。
    assert.ok(Math.abs(rtRead(transRec, coord) - expected) < 2e-6, `插值帧 ${k}`);
  }
  // 移调 + 松键的整谱渲染：确实产生出口 cue 且有持续信号。
  const transWork = validateWorkOrder({
    version: 1, rate: 8000, maximum: 1,
    envelope: {attack: 0, decay: 0, sustain: 1, release: 300},
    recordings: [{id: 'T', file: 'T.wav'}],
    parts: [{id: 't', recording: 'T', at: 0, length: 300, key: 67, velocity: 127}],
    constraints: [], selection: {forced: {T: 3}},
  });
  const transCatalog = createRecordingCatalog();
  transCatalog.load('T', buildFixtureWav({pcm: transPcm, loops: [{id: 3, first: 8, last: 48, type: 1}], includeJunk: false}));
  const transRender2 = renderSelection(transWork, transCatalog, {T: 3});
  assert.equal(transRender2.cues.length, 1);
  assert.ok(transRender2.cues[0].frame > transWork.parts[0].end);
  assert.ok(transRender2.frames.some((x) => Math.abs(x) > 0.01));
  await writeFile(join(outDir, 'transposition.wav'), encodeCuedWave({samples: transRender2.frames, rate: 8000, cues: transRender2.cues}));
  console.log(`OK roundtrip/transposition-multi-crossings (${path.turns.length} turns, inc=${inc.toFixed(4)})`);

  // --- 8. 尾音前抢位：maximum=1，A 在其 cue(146) 前于帧 96 被 B 抢位，
  //         只有真正到尾音的 B 写 cue（218），且 A 信号在抢位帧被精确切断 ---
  const stealWork = validateWorkOrder({
    version: 1, rate: 8000, maximum: 1,
    envelope: {attack: 0, decay: 0, sustain: 1, release: 1200},
    recordings: [{id: 'A', file: 'A.wav'}, {id: 'B', file: 'B.wav'}],
    parts: [
      {id: 'aStolen', recording: 'A', at: 0, length: 10, key: 60, velocity: 127},
      {id: 'bSteal', recording: 'B', at: 12, length: 10, key: 60, velocity: 127},
    ],
    constraints: [],
  });
  const stealRender = renderSelection(stealWork, catalog, {A: 2, B: 1});
  const aTrace = stealRender.trace.find((row) => row.note === 'aStolen');
  const bTrace = stealRender.trace.find((row) => row.note === 'bSteal');
  assert.equal(aTrace.reason, '复音淘汰');
  assert.equal(aTrace.exit, 96);
  assert.equal(aTrace.cueFrame, null);
  assert.equal(aTrace.reachedTail, false);
  assert.equal(bTrace.cueFrame, 218);
  assert.equal(bTrace.loopId, 1);
  assert.deepEqual(stealRender.cues.map((c) => c.frame), [218]);
  const stealWav = encodeCuedWave({samples: stealRender.frames, rate: 8000, cues: stealRender.cues});
  await writeFile(join(outDir, 'steal-before-tail.wav'), stealWav);
  const stealBack = readBackWav(await readFile(join(outDir, 'steal-before-tail.wav')));
  assert.deepEqual(stealBack.cues.map((c) => c.sampleOffset), [218]);

  const aOnlyWork = validateWorkOrder(canonicalSoloWorkOrder('A', 2, {at: 0}));
  const aOnly = renderSelection(aOnlyWork, catalog, {A: 2});
  const bOnlyWork = validateWorkOrder(canonicalSoloWorkOrder('B', 1, {at: 12}));
  const bOnly = renderSelection(bOnlyWork, catalog, {B: 1});
  for (let n = 0; n < 96; n += 1) assert.equal(stealRender.frames[n], aOnly.frames[n], `抢位前帧 ${n} 应只有 A`);
  for (let n = 96; n < bOnly.length; n += 1) assert.equal(stealRender.frames[n], bOnly.frames[n], `抢位后帧 ${n} 应与 B 单奏完全一致`);
  console.log('OK roundtrip/steal-before-tail-cue-and-cut');

  // --- 9. 普通向前循环（smpl type 0）照旧续播、不写 cue ---
  const forwardPcm = canonicalSampleArray(5);
  const forwardBytes = buildFixtureWav({pcm: forwardPcm, loops: [{id: 7, type: 0, first: 4, last: 60}], includeJunk: false});
  const forwardRec = loadWavRecording(forwardBytes, {id: 'F'});
  assert.equal(forwardRec.roundtrips.length, 0);
  assert.deepEqual(forwardRec.forward, {first: 4, last: 60});
  const forwardCatalog = createRecordingCatalog();
  forwardCatalog.load('F', forwardBytes);
  const forwardWork = validateWorkOrder({
    version: 1, rate: 8000, maximum: 1,
    envelope: {attack: 0, decay: 0, sustain: 1, release: 100},
    recordings: [{id: 'F', file: 'F.wav'}],
    parts: [{id: 'f', recording: 'F', at: 0, length: 400, key: 60, velocity: 100}],
    constraints: [],
  });
  const forwardRender = renderSelection(forwardWork, forwardCatalog, {});
  assert.equal(forwardRender.cues.length, 0);
  assert.ok(forwardRender.frames.slice(2000, 2400).some((x) => Math.abs(x) > 0.01), '向前循环段应持续有输出');
  console.log('OK roundtrip/forward-loop-legacy');

  return {outDir, clips: expectedClips, selection32: [1, 2], conflict41Diffs: diffs};
}

const invokedDirectly = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  roundtripAcceptance()
    .then((summary) => {
      console.log(`\n往返验收全部通过；产物目录 ${summary.outDir}`);
    })
    .catch((error) => {
      console.error('\n往返验收失败：');
      console.error(error);
      process.exit(1);
    });
}
