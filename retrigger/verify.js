import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';

import {
  makeAllCalibrationFixtures,
  RETRIGGER_RATE,
  RESET_FRAMES,
  SHORT_MAX_FRAMES
} from './packages.js';
import {calibrateRetriggerPackage} from './calibrate.js';
import {trackKeyboard} from './keyboard.js';
import {renderAudition, concatenateStereo} from './audition.js';
import {
  encodePcm16Wav,
  encodeInt16ChannelsWav,
  readPcm16Wav,
  writeWavFile,
  wavPeak
} from './wav.js';
import {verifyPcm16WavMatchesMix, correlationPeak, rms} from './analysis.js';
import {makeOldTail, makeMarkerTail} from './signals.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const workspace = path.resolve(here, '..');
const outDir = path.join(workspace, 'artifacts', 'retrigger');
const materialDir = path.join(outDir, 'materials');
const stemDir = path.join(outDir, 'stems');
await fs.mkdir(materialDir, {recursive: true});
await fs.mkdir(stemDir, {recursive: true});

const checks = [];
const failures = [];
function check(name, condition, detail = '') {
  const ok = Boolean(condition);
  checks.push({name, ok, detail: typeof detail === 'string' ? detail : JSON.stringify(detail)});
  if (!ok) failures.push({name, detail});
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${typeof detail === 'string' ? detail : JSON.stringify(detail)}` : ''}`);
}

function sha256FloatChannels(channels) {
  const hash = crypto.createHash('sha256');
  for (const ch of channels) {
    const bytes = new Uint8Array(ch.buffer, ch.byteOffset, ch.byteLength);
    hash.update(Buffer.from(bytes));
  }
  return hash.digest('hex');
}

function stripCalibrationReport(report) {
  const clone = JSON.parse(JSON.stringify(report, (key, value) => {
    if (key === 'fragment' || key === 'candidateSegments') return undefined;
    if (value instanceof Float64Array) return Array.from(value);
    return value;
  }));
  return clone;
}

async function writeMixWav(file, mix) {
  const bytes = encodePcm16Wav(mix);
  await writeWavFile(file, bytes);
  return bytes;
}

// ---------------------------------------------------------------------------
// 1. Manufacture the incoming calibration materials as real PCM16 WAV files,
//    read them back, and run the shared-window/channel minimax certification.
// ---------------------------------------------------------------------------
const fixtures = makeAllCalibrationFixtures();
const calibrationReports = [];
const loadedFixtures = new Map();

for (const fixture of fixtures) {
  const liveFile = path.join(materialDir, `${fixture.id}-live.wav`);
  const controlFile = path.join(materialDir, `${fixture.id}-control.wav`);
  await writeWavFile(liveFile, encodeInt16ChannelsWav({rate: fixture.rate, channels: fixture.live.channels}));
  await writeWavFile(controlFile, encodeInt16ChannelsWav({rate: fixture.rate, channels: fixture.control.channels}));

  const liveWav = readPcm16Wav(await fs.readFile(liveFile));
  const controlWav = readPcm16Wav(await fs.readFile(controlFile));
  const roundtrip = liveWav.samples.every((ch, c) => ch.every((v, i) => v === fixture.live.channels[c][i])) &&
    controlWav.samples.every((ch, c) => ch.every((v, i) => v === fixture.control.channels[c][i]));
  check(`WAV 来料往返 ${fixture.id}`, roundtrip, `${liveWav.frames} frames / ${liveWav.channels}ch`);

  const loaded = {
    ...fixture,
    live: {frames: liveWav.frames, channels: liveWav.samples},
    control: {frames: controlWav.frames, channels: controlWav.samples}
  };
  const report = calibrateRetriggerPackage(loaded);
  calibrationReports.push(report);
  loadedFixtures.set(fixture.id, {fixture: loaded, report, liveFile, controlFile});

  if (report.status === 'signed' && report.fragment) {
    const normalized = report.fragment.map(ch => Float64Array.from(ch, x => x / 32768));
    const extractedFile = path.join(materialDir, `${fixture.id}-extracted-new.wav`);
    await writeWavFile(extractedFile, encodePcm16Wav({rate: fixture.rate, left: normalized[0], right: normalized[1] ?? normalized[0]}));
  }
}

const valid = calibrationReports.find(r => r.id === 'valid-retrigger');
const ghostFront = calibrationReports.find(r => r.id === 'ghost-front-two-ghosts');
const rearExclude = calibrationReports.find(r => r.id === 'rear-window-excludes-one-ghost');
const rearTie = calibrationReports.find(r => r.id === 'rear-window-two-equal-optima');
const gainAmbiguous = calibrationReports.find(r => r.id === 'offset-unique-gain-undetermined');

check('有效来料签用', valid?.status === 'signed', valid?.reason);
check('有效来料偏移唯一为给定整数 120', valid?.optimalCalibrations.length === 1 && valid.calibration.offset === 120, valid?.calibration);
check('有效校准残差不超上限', valid?.residualOk === true, valid?.minResidual);
check('有效新声片段长度为 2400 且双声道', valid?.fragmentLength === 2400 && valid.fragment.length === 2 && valid.fragment[0].length === 2400);
check('有效片段首帧保留强特征', Math.abs(valid.fragment[0][0] - 14000) < 300 || Math.abs(valid.fragment[0][0] - 12000) < 300, {firstL: valid.fragment?.[0]?.[0], firstR: valid.fragment?.[1]?.[0]});

check('前窗两处重影判歧义停用', ghostFront?.status === 'ambiguous', ghostFront?.reason);
check('前窗歧义给出两个等优偏移', ghostFront?.optimalCalibrations.map(c => c.offset).join(',') === '160,360', ghostFront?.optimalCalibrations);
check('前窗歧义首处差异在片段第0帧第1声道', ghostFront?.firstDifference?.segmentFrame === 0 && ghostFront.firstDifference.channel === 0, ghostFront?.firstDifference);
check('前窗歧义报告含校准解释', /偏移 160[\s\S]*偏移 360/.test(ghostFront?.firstDifference?.explanation ?? ''), ghostFront?.firstDifference?.explanation);

check('后窗排除一处后唯一校准签用', rearExclude?.status === 'signed' && rearExclude.calibration.offset === 160, rearExclude?.reason);
check('后窗排除案例最优残差为零', rearExclude?.minResidual?.minResidualNumber === 0, rearExclude?.minResidual);

check('后窗等优双校准判歧义', rearTie?.status === 'ambiguous', rearTie?.reason);
check('后窗双校准恰为 A=(200,1/2) 与 B=(500,2/3)',
  rearTie?.optimalCalibrations.length === 2 &&
  rearTie.optimalCalibrations[0].offset === 200 && rearTie.optimalCalibrations[0].gainKey === '1/2' &&
  rearTie.optimalCalibrations[1].offset === 500 && rearTie.optimalCalibrations[1].gainKey === '2/3',
  rearTie?.optimalCalibrations);
check('后窗等优残差同为上限 100', rearTie?.minResidual?.minResidualNumber === 100 && rearTie.residualOk === true, rearTie?.minResidual);
check('后窗首差异数值为 9500 vs 8000',
  rearTie?.firstDifference?.values?.[0] === 9500 && rearTie.firstDifference.values?.[1] === 8000,
  rearTie?.firstDifference?.values);

check('偏移唯一但增益不可定判歧义', gainAmbiguous?.status === 'ambiguous', gainAmbiguous?.reason);
check('增益歧义只有一个偏移 80', gainAmbiguous?.optimalCalibrations.every(c => c.offset === 80) && gainAmbiguous.optimalCalibrations.length >= 2, gainAmbiguous?.optimalCalibrations);
check('增益歧义首处差异在片段首帧', gainAmbiguous?.firstDifference?.segmentFrame === 0 && gainAmbiguous.firstDifference.channel === 0, gainAmbiguous?.firstDifference);
check('增益歧义解释明确指出增益不敏感', /增益|有理/.test(gainAmbiguous?.firstDifference?.explanation ?? ''), gainAmbiguous?.firstDifference?.explanation);

const residualGate = calibrateRetriggerPackage({...loadedFixtures.get('rear-window-two-equal-optima').fixture, id: 'residual-gate-too-low', residualLimit: 99});
check('最小残差超上限时无合规签用', residualGate.status === 'rejected-residual' && residualGate.accepted === false, residualGate.reason);

// ---------------------------------------------------------------------------
// 2. Keyboard lane tracking and the four audition timelines.
// ---------------------------------------------------------------------------
const signedByKey = new Map([[60, valid]]);
const signedPackageFor = (key) => signedByKey.get(key) ?? null;
const timingOptions = {rate: RETRIGGER_RATE, resetFrames: RESET_FRAMES, shortMaxFrames: SHORT_MAX_FRAMES, signedPackageFor};

const overlapEvents = [
  {seq: 1, frame: 0, key: 60, lane: 'finger-a', type: 'down', velocity: 110},
  {seq: 2, frame: 960, key: 60, lane: 'finger-b', type: 'down', velocity: 90},
  {seq: 3, frame: 1760, key: 60, lane: 'finger-a', type: 'up'},
  {seq: 4, frame: 2400, key: 60, lane: 'finger-b', type: 'up'}
];
const overlapTrack = trackKeyboard(overlapEvents, timingOptions);
check('两指重叠：首击分类 first', overlapTrack.decisions[0].classification === 'first' && overlapTrack.decisions[0].audible);
check('两指重叠：第二路下压不击弦但占键', overlapTrack.decisions[1].classification === 'overlap-occupancy' && !overlapTrack.decisions[1].audible);
check('两指重叠：第一路抬起不重置空键', overlapTrack.releases[0].startedEmptyKey === false && overlapTrack.releases[0].remainingLanes.includes('finger-b'));
check('两指重叠：最后一路抬起才计空键', overlapTrack.releases[1].startedEmptyKey === true && overlapTrack.keyStates[0].lastReleaseFrame === 2400);

const overlapNormal = makeOldTail(7200, {seed: 11});
const overlapRender = renderAudition(overlapTrack, {
  length: 7600,
  normalSourceFor: (d) => d.seq === 1 ? {left: overlapNormal[0], right: overlapNormal[1]} : {left: new Int16Array(1), right: new Int16Array(1)}
});
overlapRender.name = 'two-finger-overlap';
check('两指重叠 WAV 只有一个声部起点', overlapRender.traces.length === 1 && overlapRender.traces[0].startFrame === 0);
const overlapWav = await writeMixWav(path.join(outDir, '01-two-finger-overlap.wav'), overlapRender);
const overlapWavCheck = verifyPcm16WavMatchesMix(overlapWav, overlapRender);
check('两指重叠 WAV 头/数据/量化与混音一致', overlapWavCheck.ok, overlapWavCheck.problems.join('; '));
const overlapRead = readPcm16Wav(overlapWav);
check('两指重叠 WAV 为立体声 16kHz PCM16', overlapRead.rate === 16000 && overlapRead.channels === 2 && overlapRead.frames === 7600);
check('两指重叠 WAV 可听峰值充足', wavPeak(overlapRead.samples[0]) > 8000, {peakL: wavPeak(overlapRead.samples[0])});
const overlapCorr = correlationPeak(overlapRead.samples[0], overlapNormal[0], 0, 32);
check('两指重叠普通样本相关峰在首击帧', overlapCorr.delta === 0 && overlapCorr.score > 0.8, overlapCorr);

const earlyEvents = [
  {seq: 1, frame: 0, key: 60, lane: 'finger-a', type: 'down', velocity: 100},
  {seq: 2, frame: 800, key: 60, lane: 'finger-a', type: 'up'},
  {seq: 3, frame: 1600, key: 60, lane: 'finger-b', type: 'down'}, // 800 < 1280
  {seq: 4, frame: 2000, key: 60, lane: 'finger-b', type: 'up'},
  {seq: 5, frame: 2600, key: 60, lane: 'finger-c', type: 'down'}, // 600 < 1280 from last lift
  {seq: 6, frame: 3000, key: 60, lane: 'finger-c', type: 'up'}
];
const earlyTrack = trackKeyboard(earlyEvents, timingOptions);
check('过早下压一：空键 800 帧 < 复位 1280', earlyTrack.decisions[1].classification === 'early-occupancy' && earlyTrack.decisions[1].gapFrames === 800);
check('过早下压二：从最后一路抬起计 600 帧而非首抬后的 1800', earlyTrack.decisions[2].classification === 'early-occupancy' && earlyTrack.decisions[2].gapFrames === 600);
check('过早下压均不击弦', earlyTrack.decisions.slice(1).every(d => !d.audible));
check('过早下压后最后抬起帧为 3000', earlyTrack.keyStates[0].lastReleaseFrame === 3000);
const earlyNormal = makeOldTail(5600, {seed: 22});
const earlyRender = renderAudition(earlyTrack, {
  length: 6200,
  normalSourceFor: (d) => d.seq === 1 ? {left: earlyNormal[0], right: earlyNormal[1]} : {left: new Int16Array(1), right: new Int16Array(1)}
});
earlyRender.name = 'premature-press';
check('过早下压 WAV 仍只有首击普通声部', earlyRender.traces.length === 1 && earlyRender.traces[0].startFrame === 0);
const earlyWav = await writeMixWav(path.join(outDir, '02-premature-press.wav'), earlyRender);
const earlyWavCheck = verifyPcm16WavMatchesMix(earlyWav, earlyRender);
check('过早下压 WAV 与确定性混音逐样本一致', earlyWavCheck.ok, earlyWavCheck.problems.join('; '));
const earlyRead = readPcm16Wav(earlyWav);
check('过早下压段后仍有旧尾但无新起点', rms(earlyRead.samples[0], 3200, 5600) > 500, {rmsTail: rms(earlyRead.samples[0], 3200, 5600)});

// Same-frame ordering: release-before-down versus down-before-release.
const sameFrameUpFirst = trackKeyboard([
  {seq: 1, frame: 0, key: 70, lane: 'a', type: 'down'},
  {seq: 10, frame: 500, key: 70, lane: 'a', type: 'up'},
  {seq: 11, frame: 500, key: 70, lane: 'b', type: 'down'}
], timingOptions);
check('同帧真实顺序：先抬后压按空键 0 帧判过早', sameFrameUpFirst.decisions[1].classification === 'early-occupancy' && sameFrameUpFirst.decisions[1].gapFrames === 0);
const sameFrameDownFirst = trackKeyboard([
  {seq: 1, frame: 0, key: 70, lane: 'a', type: 'down'},
  {seq: 10, frame: 500, key: 70, lane: 'b', type: 'down'},
  {seq: 11, frame: 500, key: 70, lane: 'a', type: 'up'}
], timingOptions);
check('同帧真实顺序：先压后抬时新压路遇重叠占键', sameFrameDownFirst.decisions[1].classification === 'overlap-occupancy');

const retriggerEvents = [
  {seq: 1, frame: 0, key: 60, lane: 'finger-a', type: 'down', velocity: 100},
  {seq: 2, frame: 600, key: 60, lane: 'finger-a', type: 'up'},
  {seq: 3, frame: 2200, key: 60, lane: 'finger-a', type: 'down', velocity: 100},
  {seq: 4, frame: 2800, key: 60, lane: 'finger-a', type: 'up'}
];
const retriggerTrack = trackKeyboard(retriggerEvents, timingOptions);
const retriggerDecision = retriggerTrack.decisions[1];
check('有效复击：空键 1600 帧落在含两端 [1280,4160]', retriggerDecision.classification === 'retrigger' && retriggerDecision.gapFrames === 1600, {gap: retriggerDecision.gapFrames});
check('有效复击使用已签片段', retriggerDecision.voice === 'fragment' && retriggerDecision.packageId === valid.id && !!retriggerDecision.fragment);
const validControl = loadedFixtures.get(valid.id).fixture.control.channels;
const retriggerLength = 6200;
const retriggerRender = renderAudition(retriggerTrack, {
  length: retriggerLength,
  normalSourceFor: (d) => d.seq === 1 ? {left: validControl[0], right: validControl[1]} : {left: new Int16Array(1), right: new Int16Array(1)}
});
retriggerRender.name = 'valid-retrigger';
check('有效复击渲染含普通旧尾与片段两声部', retriggerRender.traces.length === 2);
check('片段首帧对齐实际复击帧 2200', retriggerRender.traces[1].kind === 'fragment' && retriggerRender.traces[1].startFrame === 2200);
const retriggerWav = await writeMixWav(path.join(outDir, '03-valid-retrigger.wav'), retriggerRender);
const retriggerWavCheck = verifyPcm16WavMatchesMix(retriggerWav, retriggerRender);
check('有效复击 WAV 与混音逐样本一致', retriggerWavCheck.ok, retriggerWavCheck.problems.join('; '));
const retriggerRead = readPcm16Wav(retriggerWav);
const fragmentCorrL = correlationPeak(retriggerRead.samples[0], valid.fragment[0], 2200, 48);
const fragmentCorrR = correlationPeak(retriggerRead.samples[1], valid.fragment[1], 2200, 48);
check('WAV 中左声道新声片段相关峰精确位于 2200', fragmentCorrL.delta === 0 && fragmentCorrL.score > 0.55, fragmentCorrL);
check('WAV 中右声道新声片段相关峰精确位于 2200', fragmentCorrR.delta === 0 && fragmentCorrR.score > 0.55, fragmentCorrR);
const fragmentHash = sha256FloatChannels(valid.fragment);
check('签用片段具有确定性哈希', /^[0-9a-f]{64}$/.test(fragmentHash), fragmentHash);

// Boundary inclusivity checks use a minimal signed package so the classifier
// reaches the timing branch; certification itself is tested separately.
const boundaryOptions = {
  ...timingOptions,
  signedPackageFor: () => ({status: 'signed', id: 'boundary-probe', fragment: [new Float64Array(1), new Float64Array(1)]})
};
for (const [gap, expected] of [[RESET_FRAMES, 'retrigger'], [SHORT_MAX_FRAMES, 'retrigger'], [RESET_FRAMES - 1, 'early-occupancy'], [SHORT_MAX_FRAMES + 1, 'normal-reset']]) {
  const track = trackKeyboard([
    {seq: 1, frame: 0, key: 61, lane: 'a', down: true, type: 'down'},
    {seq: 2, frame: 100, key: 61, lane: 'a', type: 'up'},
    {seq: 3, frame: 100 + gap, key: 61, lane: 'b', type: 'down'}
  ], boundaryOptions);
  check(`空键边界 gap=${gap} 分类 ${expected}`, track.decisions[1].classification === expected, track.decisions[1].classification);
}

// Old-tail pool eviction ("stolen tail is not restored").
const stolenEvents = [
  {seq: 1, frame: 0, key: 60, lane: 'a', type: 'down', velocity: 100},
  {seq: 2, frame: 500, key: 60, lane: 'a', type: 'up'},
  {seq: 3, frame: 800, key: 62, lane: 'b', type: 'down', velocity: 90},
  {seq: 4, frame: 1200, key: 62, lane: 'b', type: 'up'},
  {seq: 5, frame: 2200, key: 60, lane: 'a', type: 'down', velocity: 100},
  {seq: 6, frame: 2800, key: 60, lane: 'a', type: 'up'}
];
const stolenTrack = trackKeyboard(stolenEvents, timingOptions);
const tailA = makeMarkerTail(7000, {seed: 701, tone: 196});
const tailB = makeMarkerTail(7000, {seed: 702, tone: 247});
const stolenLength = 8200;
const stolenRender = renderAudition(stolenTrack, {
  length: stolenLength,
  poolBudget: 2,
  normalSourceFor: (d) => {
    if (d.seq === 1) return {left: tailA[0], right: tailA[1]};
    if (d.seq === 3) return {left: tailB[0], right: tailB[1]};
    return {left: new Int16Array(1), right: new Int16Array(1)};
  }
});
stolenRender.name = 'old-tail-stolen';
check('旧尾抢出：预算 2 在复击时淘汰最旧 A', stolenRender.evictions.length === 1 && stolenRender.evictions[0].voiceId === 'voice-seq1-key60' && stolenRender.evictions[0].evictedAtFrame === 2200, stolenRender.evictions);
check('旧尾抢出：B 与新片段仍在池', stolenRender.traces.length === 3 && stolenRender.traces.find(t => t.voiceId === 'voice-seq3-key62').evictedAtFrame === null && stolenRender.traces[2].startFrame === 2200);
check('旧尾抢出：被抢 A 没有恢复声部', stolenRender.traces.filter(t => t.voiceId === 'voice-seq1-key60').length === 1 && stolenRender.traces[0].evictedAtFrame === 2200);
const stolenWav = await writeMixWav(path.join(outDir, '04-old-tail-stolen.wav'), stolenRender);
const stolenWavCheck = verifyPcm16WavMatchesMix(stolenWav, stolenRender);
check('旧尾被抢 WAV 与截断混音逐样本一致', stolenWavCheck.ok, stolenWavCheck.problems.join('; '));

const keptRender = renderAudition(stolenTrack, {
  length: stolenLength,
  poolBudget: Number.POSITIVE_INFINITY,
  normalSourceFor: (d) => {
    if (d.seq === 1) return {left: tailA[0], right: tailA[1]};
    if (d.seq === 3) return {left: tailB[0], right: tailB[1]};
    return {left: new Int16Array(1), right: new Int16Array(1)};
  }
});
await writeMixWav(path.join(stemDir, '04-counterfactual-old-tail-kept.wav'), keptRender);
let beforeDiff = 0;
let afterDiff = 0;
for (let f = 0; f < stolenLength; f += 1) {
  const d = Math.abs(stolenRender.left[f] - keptRender.left[f]) + Math.abs(stolenRender.right[f] - keptRender.right[f]);
  if (f < 2200) beforeDiff += d;
  else afterDiff += d;
}
check('抢尾前后对照：2200 前完全相同，2200 后 A 被截断产生差异', beforeDiff === 0 && afterDiff > 100, {beforeDiff, afterDiff});
const stolenRead = readPcm16Wav(stolenWav);
const tailTailTemplate = tailA[0].subarray(2200, 3200);
const absentTailCorr = correlationPeak(stolenRead.samples[0], tailTailTemplate, 2200, 16);
check('WAV 中被抢 A 的后段模板不在 2200 后原位出现（相关分低）', absentTailCorr.score < 0.45, absentTailCorr);

// Combined listening file.
const combined = concatenateStereo([overlapRender, earlyRender, retriggerRender, stolenRender], 1200);
const combinedWav = encodePcm16Wav(combined);
await writeWavFile(path.join(outDir, 'retrigger-audition.wav'), combinedWav);
const combinedCheck = verifyPcm16WavMatchesMix(combinedWav, combined);
check('合并试听 WAV 与四段拼接一致', combinedCheck.ok, combinedCheck.problems.join('; '));
const combinedRead = readPcm16Wav(combinedWav);
check('合并试听 WAV 规格正确', combinedRead.rate === 16000 && combinedRead.channels === 2 && combinedRead.frames === combined.length);

// Material manifest and full machine report.
const materialManifest = {
  version: 1,
  rate: RETRIGGER_RATE,
  windows: {resetFrames: RESET_FRAMES, shortMaxFrames: SHORT_MAX_FRAMES, inclusive: true},
  materials: fixtures.map(f => ({
    id: f.id,
    description: f.description,
    liveWav: `materials/${f.id}-live.wav`,
    controlWav: `materials/${f.id}-control.wav`,
    segmentWav: f.expected?.status === 'signed' ? `materials/${f.id}-extracted-new.wav` : undefined,
    witness: f.witness,
    witnessWindows: f.witnessWindows,
    segment: f.segment,
    offset: f.offset,
    offsetCandidates: f.offsetCandidates,
    offsetRange: f.offsetRange,
    gainRange: f.gainRange,
    residualLimit: f.residualLimit,
    expected: f.expected
  }))
};
await fs.writeFile(path.join(materialDir, 'package-manifest.json'), JSON.stringify(materialManifest, null, 2));

const report = {
  generatedAt: new Date().toISOString(),
  task: '同键短间隔复击试听与来料校准签用',
  constants: {rate: RETRIGGER_RATE, resetMs: RESET_FRAMES * 1000 / RETRIGGER_RATE, shortMaxMs: SHORT_MAX_FRAMES * 1000 / RETRIGGER_RATE, resetFrames: RESET_FRAMES, shortMaxFrames: SHORT_MAX_FRAMES},
  checks,
  failures,
  calibration: calibrationReports.map(stripCalibrationReport),
  audition: {
    files: [
      '01-two-finger-overlap.wav',
      '02-premature-press.wav',
      '03-valid-retrigger.wav',
      '04-old-tail-stolen.wav',
      'retrigger-audition.wav',
      'stems/04-counterfactual-old-tail-kept.wav'
    ],
    combinedSegments: combined.segments,
    retriggerAlignment: {eventFrame: 2200, eventMs: 2200 * 1000 / RETRIGGER_RATE, segmentFirstFrameUsed: 0, fragmentSha256: fragmentHash},
    evictions: stolenRender.evictions
  }
};
await fs.writeFile(path.join(outDir, 'verification-report.json'), JSON.stringify(report, null, 2));

const html = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>同键短间隔复击试听核对</title>
<style>
body{font-family:system-ui,-apple-system,"Segoe UI",sans-serif;max-width:980px;margin:2rem auto;padding:0 1rem;line-height:1.6;color:#172033;background:#f7f8fb}
h1,h2{line-height:1.25}.card{background:#fff;border:1px solid #d9deea;border-radius:14px;padding:1rem 1.25rem;margin:1rem 0;box-shadow:0 2px 10px #1b2a4a0a}
audio{width:100%;margin:.5rem 0}.ok{color:#087a3b;font-weight:700}.fail{color:#b42318;font-weight:700}
table{border-collapse:collapse;width:100%;font-size:.92rem}td,th{border-bottom:1px solid #e4e8f2;padding:.45rem .5rem;text-align:left;vertical-align:top}
code{background:#eef2ff;padding:.1rem .35rem;border-radius:5px}.muted{color:#5d6b85}
</style></head><body>
<h1>同键短间隔复击：试听与 WAV 核对</h1>
<p class="muted">16 kHz 双声道 PCM16。空键窗口含两端：<code>${RESET_FRAMES}</code>–<code>${SHORT_MAX_FRAMES}</code> 帧（80–260 ms），从每键最后一路抬起计起。</p>
<div class="card"><h2>连续试听</h2><audio controls src="retrigger-audition.wav"></audio>
<p class="muted">顺序：两指重叠 → 过早下压 → 有效复击 → 旧尾被抢；段间 75 ms 静音。</p></div>
${[
  ['01-two-finger-overlap.wav','两指重叠','第二路在第一路未抬时按下，只占键；最后一路抬起才开始空键计时，WAV 中只有首击普通样本起点。'],
  ['02-premature-press.wav','过早下压','空键 800/600 帧均小于 1280 帧复位时长；两次下压不击弦，第二次从最后一路抬起计为 600 帧。'],
  ['03-valid-retrigger.wav','有效复击','最后一路抬起后 1600 帧复击，落在含两端窗口；已签新声片段首帧精确对齐 2200 帧，旧尾继续。'],
  ['04-old-tail-stolen.wav','旧尾被抢','池预算 2：复击加入时最旧尾 A 在 2200 帧被抢出并截断；B 与新片段照常，A 不恢复。另附 <a href="stems/04-counterfactual-old-tail-kept.wav">未抢尾对照</a>。']
].map(([file,title,desc]) => `<section class="card"><h2>${title}</h2><audio controls src="${file}"></audio><p>${desc}</p></section>`).join('\n')}
<section class="card"><h2>自动核对结果（${checks.filter(c=>c.ok).length}/${checks.length} 通过）</h2>
<table><thead><tr><th>检查</th><th>结果</th><th>证据</th></tr></thead><tbody>
${checks.map(c => `<tr><td>${c.name}</td><td class="${c.ok?'ok':'fail'}">${c.ok?'PASS':'FAIL'}</td><td><code>${String(c.detail).slice(0,500)}</code></td></tr>`).join('\n')}
</tbody></table>
<p>完整机器报告：<a href="verification-report.json">verification-report.json</a>；来料清单：<a href="materials/package-manifest.json">materials/package-manifest.json</a>。</p></section>
</body></html>`;
await fs.writeFile(path.join(outDir, 'audition.html'), html);

console.log(`\nWrote ${checks.filter(c=>c.ok).length}/${checks.length} checks; artifacts in ${outDir}`);
if (failures.length) {
  console.error(`\n${failures.length} verification failure(s):`);
  for (const f of failures) console.error(`- ${f.name}: ${typeof f.detail === 'string' ? f.detail : JSON.stringify(f.detail)}`);
  process.exitCode = 1;
}
