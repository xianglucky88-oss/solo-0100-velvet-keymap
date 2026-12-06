import assert from 'node:assert/strict';

import {renderScore} from '../domain/compile.js';
import {encodeWave} from '../domain/wave.js';
import {report} from '../domain/trace-report.js';
import {
  tuningAcceptanceScenario,
  tuningConflictScenario,
  tuningEvictionPhrase,
  tuningAnchoredEvictionPhrase
} from '../domain/tuning-demo.js';

function int16At(wav, frame, channel) {
  const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
  return view.getInt16(44 + frame * 4 + channel * 2, true);
}

export function tuningCheck() {
  const input = tuningAcceptanceScenario();
  const out = renderScore(input);

  assert.equal(out.left.length, 512, '试音应渲染 512 帧');
  assert.equal(out.right.length, 512, '左右声道均应为 512 帧');
  assert.ok(out.tuning, '启用调律后应返回逐帧调律计划');
  assert.equal(out.tuning.maxLoss, 1, '全谱最坏损失应为 1');
  assert.equal(out.tuning.frames[79].deviations[60], 0, 'C 在帧 79 应锚零');
  assert.equal(out.tuning.frames[79].deviations[64], 1, 'E 在帧 79 的最优偏差应为 +1');
  assert.equal(out.tuning.frames[79].deviations[67], 2, 'G 在帧 79 应随目标与步幅取 +2');
  assert.equal(out.tuning.frames[80].deviations[64], 0, 'E 在帧 80 应达到零锚点');
  assert.equal(out.tuning.frames[80].deviations[67], 1, 'G 在帧 80 应满足 E-G 目标');

  const cTail = out.tuning.frames.slice(80, 88).flatMap((frame) =>
    frame.tails.filter((tail) => tail.key === 60)
  );
  assert.equal(cTail.length, 8, 'C 应有 1 ms、8 帧尾音记录');
  assert.ok(cTail.every((tail) => tail.cents === 0), 'C 尾音应沿用零偏差且不进入损失');
  assert.ok(out.tuning.frames[80].tails.some((tail) => tail.key === 60 && tail.cents === 0));

  const wav = encodeWave(out);
  assert.equal(wav.length, 44 + 512 * 4, 'WAV 长度应与 512 帧双声道 PCM16 一致');
  const wavView = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
  assert.equal(new TextDecoder().decode(wav.slice(0, 4)), 'RIFF');
  assert.equal(wavView.getUint32(40, true), 512 * 4, 'WAV data 长度应吻合');

  const rightAt80 = int16At(wav, 80, 1);
  const legacy = renderScore({...input, tuning: null});
  const legacyWav = encodeWave(legacy);
  const legacyRightAt80 = int16At(legacyWav, 80, 1);
  assert.equal(legacyRightAt80, 8000, '零偏差时帧 80 右声道应停在源 PCM 索引 80 的值');
  assert.ok(rightAt80 > 8000, `帧 80 右声道应体现读头位置已大于 80，实际 PCM16=${rightAt80}`);
  assert.ok(rightAt80 > legacyRightAt80, '调律后的帧 80 右声道应不同于零偏差位置');

  const summary = report(out);
  assert.equal(summary.frames, 512);
  assert.equal(summary.tuning.maxLoss, out.tuning.maxLoss);
  const serialized = JSON.stringify(summary);
  assert.ok(serialized.includes('"maxLoss":1'), '声部 JSON 应包含同一最大损失');
  assert.ok(serialized.includes('"frame":79'), '声部 JSON 应包含逐帧键组与偏差');
  assert.equal(encodeWave(out).length, wav.length, '试听与下载必须使用同一 WAV 编码结果');

  assert.throws(
    () => renderScore(tuningConflictScenario()),
    /步幅|无解|锚点|调律/,
    'E 的相邻锚点 +1/-1 超过步幅 1 时应停交并说明'
  );

  assert.throws(
    () => renderScore(tuningAnchoredEvictionPhrase()),
    /帧 16.*未作为按旧规则获位|锚点无效|停止交件/,
    '帧 16 被高键抢位的 C 不能满足锚点，应停交'
  );

  const phrase = tuningEvictionPhrase();
  const phraseOut = renderScore(phrase);
  const cTrace = phraseOut.trace.find((voice) => voice.key === 60);
  assert.equal(cTrace.reason, '复音淘汰');
  assert.equal(cTrace.exit, 16, 'C 应在高键抢位的帧 16 被淘汰');
  assert.ok(!phraseOut.tuning.frames[16].keys.includes(60), '帧 16 键组不应再包含被抢掉的 C');
  const phraseLegacy = renderScore({...phrase, tuning: null});
  assert.deepEqual(Array.from(phraseOut.left), Array.from(phraseLegacy.left), '无目标零偏差时左声道应与旧试听一致');
  assert.deepEqual(Array.from(phraseOut.right), Array.from(phraseLegacy.right), '无目标零偏差时右声道应与旧试听一致');

  const nonLoop = JSON.parse(JSON.stringify(input));
  delete nonLoop.samples[0].loop;
  assert.throws(
    () => renderScore(nonLoop),
    /非循环来料|停交/,
    '实际获位的非循环来料应停止交件并说明'
  );

  assert.throws(
    () => renderScore({...input, maximum: 6}),
    /最多为 5|复音位最多/,
    '启用调律时复音位不得超过 5'
  );

  const untuned = renderScore({...input, tuning: undefined});
  assert.equal(untuned.tuning, undefined, '未启用调律的谱应保持旧产物结构');
}
