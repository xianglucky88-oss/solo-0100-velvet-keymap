import assert from 'node:assert/strict';
import {mkdir, writeFile} from 'node:fs/promises';
import {join} from 'node:path';

import {boothTrial} from '../domain/booth-demo.js';
import {solveCalibration, evaluate, PCM_MIN, PCM_MAX} from '../domain/calibration.js';
import {encodeMonoWave} from '../domain/booth-wave.js';
import {verifyFromWaves} from '../domain/booth-verify.js';
import {boothTarget, quantizeHalfAway} from '../domain/booth-target.js';

const OUT_DIR = new URL('../build/booth/', import.meta.url).pathname;

// 由试音描述构造求解器输入，并保留元数据供回读校验。
function buildModel(spec) {
  return {
    rate: spec.rate,
    frames: spec.target.length,
    horizon: spec.target.length + 2,
    speakers: spec.speakers.length,
    target: spec.target,
    tolerance: spec.tolerance,
    allowed: spec.speakers.map((s) => [...s.allowed].sort((a, b) => a - b)),
    points: spec.points.map((p) => ({id: p.id, gains: p.gains.map((row) => [...row])})),
    speakerIds: spec.speakers.map((s) => s.id),
  };
}

function runTrial() {
  const spec = boothTrial();
  const model = buildModel(spec);
  const solution = solveCalibration(spec);
  if (!solution.feasible) throw new Error(`试音无解：${solution.reason}`);

  // 题目给定的最优漏音为 4（三次有声按 第一、第二、第二 只分派），漏音观测窗含片段后两帧。
  assert.equal(solution.leakage, 4, '最小邻区绝对读数总和应为 4');
  assert.deepEqual(solution.sequences[0], [2, 0, 0, 0], '第一只扬声器序列');
  assert.deepEqual(solution.sequences[1], [0, 2, 0, 2], '第二只扬声器序列');
  assert.deepEqual(solution.audience, [2, 2, 0, 2], '观众席读数须逐帧命中目标');
  assert.deepEqual(solution.tailAudience, [0, 0], '片段外观众席回到零');
  assert.deepEqual(solution.neighbor, [0, 2, 0, -2, 0, 0], '邻区读数（含后两帧）');
  assert.equal(solution.maxResidual, 0, '零容差下残差须全为零');
  assert.equal(solution.clipped, 0, '全程不截幅');

  // 穷举三次有声帧的 8 种单扬声器分派（每帧至多一只出声），独立确认最优漏音。
  const assignments = [[0, 0, 0], [0, 0, 1], [0, 1, 0], [0, 1, 1], [1, 0, 0], [1, 0, 1], [1, 1, 0], [1, 1, 1]];
  const costs = assignments.map((pick) => {
    const seq = [
      [pick[0] === 0 ? 2 : 0, pick[1] === 0 ? 2 : 0, 0, pick[2] === 0 ? 2 : 0],
      [pick[0] === 1 ? 2 : 0, pick[1] === 1 ? 2 : 0, 0, pick[2] === 1 ? 2 : 0],
    ];
    const candidate = {...buildModel(boothTrial()), seq, horizon: 4 + 2};
    const audit = evaluate(candidate);
    assert.equal(audit.clipped, 0);
    return audit.leakage;
  });
  assert.equal(Math.min(...costs), 4, '穷举最小漏音应为 4');
  assert.equal(costs[7], 6, '三次有声都用第二只时漏音应为 6');
  // 第一、第二、第二只（pick=[0,1,1]）漏音为 4。
  assert.equal(costs[3], 4, '第一、第二、第二只分派漏音应为 4');

  // 编码为等长单声道 PCM16 WAV 并回读，重算两测点读数与漏音。
  const waves = solution.sequences.map((pcm, i) => ({
    name: `booth-speaker-${i + 1}.wav`,
    bytes: encodeMonoWave({pcm, rate: spec.rate}),
  }));
  const verification = verifyFromWaves({waves, model});
  assert.ok(verification.ok, verification.issues.join('；'));
  assert.deepEqual(verification.audience, [2, 2, 0, 2], '回读观众席读数');
  assert.deepEqual(verification.neighbor, [0, 2, 0, -2, 0, 0], '回读邻区读数（含后两帧）');
  assert.equal(verification.leakage, 4, '回读漏音');
  assert.equal(verification.frames, 4, '每只 WAV 等长 4 帧');

  return {spec, model, solution, waves, verification, exhaustive: assignments.map((a, i) => ({pick: a, leakage: costs[i]}))};
}

const checks = {
  // 主试音：求解、最优性、WAV 回读与漏音全链路。
  trial() {
    const out = runTrial();
    return out;
  },
  // 半格远离零取整：0.5/32768 这类半格向上，负半格向下。
  rounding() {
    assert.equal(quantizeHalfAway(0.5 / 32768), 1);
    assert.equal(quantizeHalfAway(-0.5 / 32768), -1);
    assert.equal(quantizeHalfAway(0), 0);
    assert.equal(quantizeHalfAway(1), 32767);
    assert.equal(quantizeHalfAway(-1), -32768);
    assert.equal(quantizeHalfAway(2 / 32768), 2);
  },
  // 目标抽取：至多 128 帧，起点之后不足的片段外部分一律为零。
  target() {
    const mono = Float32Array.from({length: 130}, (_, i) => (i < 5 ? i * 2 / 32768 : 0));
    const t = boothTarget({mono, start: 3, frames: 6});
    assert.deepEqual(t, [6, 8, 0, 0, 0, 0]);
    const long = boothTarget({mono, start: 0, frames: 128});
    assert.equal(long.length, 128, '目标上限 128 帧');
    assert.ok(long.every((v) => v >= PCM_MIN && v <= PCM_MAX));
    // 起点靠近母线末端：越界帧（片段外）保持零。
    const tail = boothTarget({mono, start: 128, frames: 4});
    assert.deepEqual(tail, [0, 0, 0, 0]);
    // 超上限帧数被校验拒绝。
    assert.throws(() => boothTarget({mono, start: 0, frames: 200}), /128/);
  },
  // 无解报告：零容差下要求一个无法由许可值合成的目标。
  infeasible() {
    const result = solveCalibration({
      target: [3],
      tolerance: 0,
      speakers: [{allowed: [0, 2]}, {allowed: [0, 2]}],
      points: [
        {gains: [[1, 0, 0], [1, 0, 0]]},
        {gains: [[0, 2, 0], [-1, 0, 0]]},
      ],
    });
    assert.equal(result.feasible, false);
    assert.ok(result.reason.includes('无'));
  },
  // 容差放宽后恢复可行，并仍最小化邻区漏音。
  tolerance() {
    const result = solveCalibration({
      target: [3],
      tolerance: 1,
      speakers: [{allowed: [0, 2]}, {allowed: [0, 2]}],
      points: [
        {gains: [[1, 0, 0], [1, 0, 0]]},
        {gains: [[0, 2, 0], [-1, 0, 0]]},
      ],
    });
    assert.equal(result.feasible, true);
    assert.ok(Math.abs(result.audience[0] - 3) <= 1);
  },
  // 许可值必须含零，否则校验拒绝。
  validation() {
    assert.throws(() => solveCalibration({
      target: [0],
      speakers: [{allowed: [1, 2]}],
      points: [{gains: [[1, 0, 0]]}, {gains: [[1, 0, 0]]}],
    }), /含零/);
  },
};

const selected = process.argv[2];
if (selected && !Object.hasOwn(checks, selected)) throw new Error(`未知检查 ${selected}`);
for (const [name, check] of Object.entries(checks)) {
  if (selected && name !== selected) continue;
  const value = check();
  console.log(`OK ${name}`);
  if (name === 'trial' && value) {
    await mkdir(OUT_DIR, {recursive: true});
    for (const wave of value.waves) await writeFile(join(OUT_DIR, wave.name), wave.bytes);
    const report = {
      target: value.solution.target,
      tolerance: value.solution.tolerance,
      rate: value.spec.rate,
      speakers: value.model.speakerIds.map((id, i) => ({
        id,
        wav: value.waves[i].name,
        pcm: Array.from(value.solution.sequences[i]),
      })),
      audience: value.verification.audience,
      tailAudience: value.verification.tailAudience,
      neighbor: value.verification.neighbor,
      tailNeighbor: value.verification.tailNeighbor,
      residual: value.verification.residual,
      leakage: value.verification.leakage,
      clipped: value.verification.clipped,
      exhaustive: value.exhaustive,
      readbackOk: value.verification.ok,
    };
    await writeFile(join(OUT_DIR, 'booth-report.json'), JSON.stringify(report, null, 2));
    console.log(`已写入 ${value.waves.map((w) => w.name).join('、')} 与 booth-report.json 至 ${OUT_DIR}`);
  }
}
