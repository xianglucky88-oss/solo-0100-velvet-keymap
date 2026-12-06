import {decodeMonoWave} from './booth-wave.js';
import {evaluate} from './calibration.js';
import {requireValue} from '../core/validation.js';

// 回读每只扬声器的等长单声道 PCM16 WAV，独立重算两测点逐帧读数（含片段后两帧）与漏音，
// 并复核容差、不截幅、片段外零值、等长与许可值约束。
export function verifyFromWaves({waves, model}) {
  const decoded = waves.map((w) => decodeMonoWave(w.bytes));
  const length = decoded[0].pcm.length;
  const issues = [];
  decoded.forEach((d, i) => {
    if (d.pcm.length !== length) issues.push(`扬声器 ${i + 1} WAV 长度不一致`);
    if (d.rate !== model.rate) issues.push(`扬声器 ${i + 1} 采样率不符`);
  });
  const seq = decoded.map((d) => Array.from(d.pcm));
  requireValue(seq.length === model.speakers, '回读扬声器数量与模型不符');
  const rebuilt = {
    frames: length,
    horizon: length + 2,
    speakers: seq.length,
    seq,
    points: model.points,
    target: model.target,
    tolerance: model.tolerance,
  };
  const result = evaluate(rebuilt);

  // 许可值核验：回读样值必须落在该扬声器允许集合内。
  seq.forEach((row, s) => {
    const allowed = new Set(model.allowed[s]);
    row.forEach((value, frame) => {
      if (!allowed.has(value)) issues.push(`扬声器 ${s + 1} 帧 ${frame} 样值 ${value} 不在许可集合`);
    });
  });
  if (!result.withinTolerance) issues.push('观众席含尾两帧逐帧读数超出容差');
  if (result.clipped > 0) issues.push(`存在 ${result.clipped} 个截幅读数`);
  // 片段外不放音：尾两帧观众席必须读到零（邻区可能有延迟漏音，已计入 leakage）。
  for (let frame = length; frame < rebuilt.horizon; frame += 1) {
    if (result.audience[frame] !== 0) issues.push('片段外观众席仍有放音读数');
  }

  return {
    ok: issues.length === 0,
    issues,
    frames: length,
    audience: result.audience.slice(0, length),
    neighbor: result.neighbor,
    tailAudience: result.audience.slice(length),
    tailNeighbor: result.neighbor.slice(length),
    residual: result.residual,
    maxResidual: result.maxResidual,
    leakage: result.leakage,
    clipped: result.clipped,
    decoded,
  };
}
