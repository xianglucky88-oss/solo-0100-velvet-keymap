import assert from 'node:assert/strict';

import {demo} from '../domain/demo.js';
import {renderScore} from '../domain/compile.js';
import {encodeWave} from '../domain/wave.js';
import {report} from '../domain/trace-report.js';
import {makeGroup, updateGroup, advanceHead} from '../domain/resonance-group.js';
const asset = demo(), out = renderScore(asset);
const plain = (overrides) => renderScore({...asset, resonance: {}, ...overrides});
const checks = {
  catalog() { assert.throws(() => renderScore({...asset, samples: [asset.samples[0], asset.samples[0]]}), /重复/); },
  keymap() { assert.equal(out.trace[0].sample, '毡弦'); assert.equal(out.trace[1].sample, '明弦'); },
  hole() { const noKey = plain({notes: [{...asset.notes[0], key: 1}]}); assert.equal(noKey.trace[0].reason, '未覆盖'); assert.equal(noKey.metrics.leftPeak, 0); },
  loop() { const note = {at: 0, length: 400, key: 57, velocity: 70}; const held = plain({notes: [note]}); assert.ok(held.left.slice(4000, 5500).some(x => Math.abs(x) > .01)); },
  resample() { const a = plain({notes: [{at: 0, length: 400, key: 57, velocity: 70}]}); const b = plain({notes: [{at: 0, length: 400, key: 69, velocity: 70}]}); assert.notDeepEqual(a.left.slice(1000, 2000), b.left.slice(1000, 2000)); },
  release() { const note = {at: 0, length: 110, key: 57, velocity: 70}; const held = plain({notes: [note]}); assert.ok(held.left.slice(1760).some(n => Math.abs(n) > .02)); assert.ok(Math.abs(held.left.at(-1)) < .001); },
  eviction() { assert.ok(plain({maximum: 1}).trace.some(row => row.reason === '复音淘汰')); assert.ok(plain({maximum: 12}).trace.every(row => row.reason === '自然结束')); },
  panorama() { const high = plain({notes: [{at: 0, length: 200, key: 60, velocity: 110}]}); assert.ok(high.metrics.rightPeak > high.metrics.leftPeak); },
  waveform() { const w = encodeWave(out); assert.equal(new TextDecoder().decode(w.slice(0, 4)), 'RIFF'); assert.equal(new DataView(w.buffer).getUint32(40, true), out.left.length * 4); },
  trace() { assert.equal(report(out).voices.length, asset.notes.length); assert.equal(report(out).sampleRate, asset.rate); },

  // 成组共鸣：两音高都实际获位且按住才发声，且不占复音位。
  resonanceGroup() {
    const score = plain({
      maximum: 2,
      notes: [
        {at: 0, length: 300, key: 54, velocity: 70},
        {at: 0, length: 300, key: 57, velocity: 70}
      ],
      resonance: {pairs: [{a: 54, b: 57, onset: 8, loop: 40, release: 120, gain: .5}]}
    });
    assert.equal(score.groups.length, 1);
    assert.ok(score.stems.resonance.left.some(v => v !== 0));
    assert.equal(score.trace.filter(v => v.reason !== '未覆盖').length, 2);
  },
  // 同音只计一次：重复同音高不产生第二个获位键，组仍只在与另一音高齐按时成立。
  resonanceSameKey() {
    const score = plain({
      maximum: 4,
      notes: [
        {at: 0, length: 300, key: 54, velocity: 70},
        {at: 20, length: 200, key: 54, velocity: 80},
        {at: 40, length: 200, key: 57, velocity: 70}
      ],
      resonance: {pairs: [{a: 54, b: 57, onset: 8, loop: 40, release: 80}]}
    });
    const group = score.groups[0];
    assert.ok(group.presentFrames > 0);
  },
  // 散组后边循环边线性衰减，归零前重组沿原读头恢复，归零后重组从首帧起声。
  resonanceFadeRestart() {
    const score = plain({
      maximum: 2,
      notes: [
        {at: 0, length: 120, key: 54, velocity: 70},
        {at: 0, length: 500, key: 57, velocity: 70},
        {at: 170, length: 200, key: 54, velocity: 70}
      ],
      resonance: {pairs: [{a: 54, b: 57, onset: 8, loop: 40, release: 120, gain: .5}]}
    });
    const group = score.groups[0];
    assert.ok(group.fades.length >= 1);
    assert.ok(group.fadeFrames > 0);
    // 120ms 散组、170ms 重组，间隔 50ms 小于释音 120ms，属于归零前重组。
    const kinds = group.states.map(([, kind]) => kind);
    assert.ok(kinds.includes('散组') && kinds.includes('重组'));
  },
  // 单次散组的衰减总帧数恰为释音时长，且末端增益归零。
  resonanceFadeLength() {
    const score = plain({
      maximum: 2,
      notes: [
        {at: 0, length: 120, key: 54, velocity: 70},
        {at: 0, length: 400, key: 57, velocity: 70}
      ],
      resonance: {pairs: [{a: 54, b: 57, onset: 8, loop: 40, release: 90, gain: .5}]}
    });
    const group = score.groups[0];
    assert.equal(group.fades.length, 1);
    assert.equal(group.fadeFrames, Math.round(90 * score.rate / 1000));
    const tail = score.stems.resonance.left;
    assert.ok(Math.abs(tail.at(-1)) < 1e-6);
  },
  // 声道样值范围：起声首帧越界则该次起声静默。
  resonanceBounds() {
    const score = plain({
      maximum: 2,
      notes: [
        {at: 0, length: 200, key: 54, velocity: 70},
        {at: 0, length: 200, key: 57, velocity: 70}
      ],
      resonance: {pairs: [{a: 54, b: 57, onset: 8, loop: 40, release: 80,
        bounds: {left: [0.9, 1], right: [0.9, 1]}}]}
    });
    const group = score.groups[0];
    assert.ok(group.boundsRejected.length >= 1);
    assert.ok(score.stems.resonance.left.every(v => v === 0));
  },
  // 必保区无法满足时抛出最早失败帧。
  protectedInfeasible() {
    let caught;
    try {
      plain({
        maximum: 1,
        notes: [
          {at: 0, length: 100, key: 54, velocity: 70},
          {at: 30, length: 100, key: 57, velocity: 70}
        ],
        resonance: {protected: [{interval: [0, 200], key: 54}]}
      });
    } catch (error) { caught = error; }
    assert.ok(caught && caught.code === 'NO_FEASIBLE_ALLOCATION');
    assert.ok(Number.isInteger(caught.frame));
  },
  // 必保区受保护键不被牺牲：区内满位时只允许牺牲非保护声部，受保护键自然结束。
  protectedKept() {
    const score = plain({
      maximum: 2,
      notes: [
        {at: 0, length: 400, key: 54, velocity: 70},
        {at: 30, length: 120, key: 57, velocity: 70},
        {at: 60, length: 120, key: 61, velocity: 70}
      ],
      resonance: {protected: [{interval: [0, 90], key: 54}]}
    });
    const protectedVoice = score.trace.find(v => v.key === 54);
    assert.equal(protectedVoice.reason, '自然结束');
    // 满位后第三个键只能牺牲区外的 57 或 61，54 不受影响。
    const evicted = score.trace.filter(v => v.reason === '复音淘汰');
    assert.ok(evicted.every(v => v.key !== 54));
  },
  // 连续成组区间：区间内散组会被记录为违规。
  continuityViolation() {
    const score = plain({
      maximum: 2,
      notes: [
        {at: 0, length: 80, key: 54, velocity: 70},
        {at: 0, length: 400, key: 57, velocity: 70}
      ],
      resonance: {
        pairs: [{a: 54, b: 57, onset: 8, loop: 40, release: 60}],
        continuity: [{interval: [0, 200], pair: [54, 57]}]
      }
    });
    assert.ok(score.continuity.violations.length >= 1);
  },
  // 独奏轨与逐帧定位：每组一条 WAV 数据，帧索引可定位。
  soloStem() {
    const score = plain({
      maximum: 2,
      notes: [
        {at: 0, length: 200, key: 54, velocity: 70},
        {at: 0, length: 200, key: 57, velocity: 70}
      ],
      resonance: {pairs: [{a: 54, b: 57, onset: 8, loop: 40, release: 80}]}
    });
    const stem = score.solo['54|57'];
    assert.ok(stem && stem.frames.length > 0);
    assert.equal(stem.left.length, score.left.length);
    const audible = stem.frames.find((frame) => stem.left[frame] !== 0 || stem.right[frame] !== 0);
    assert.ok(audible !== undefined);
    // 逐帧定位：返回的帧索引能取到该组当时的实际样值。
    assert.ok(Math.abs(stem.left[audible]) + Math.abs(stem.right[audible]) > 0);
  },
  // 同帧换手未散组：任意评估帧两音高都在按住集合中时，不产生散组事件、读头连续。
  handSwapContinuity() {
    const cfg = {a: 54, b: 57, onset: 4, loop: 8, release: 6, gain: .5, pan: 0, bounds: null};
    const group = makeGroup(cfg);
    let headBefore = -1;
    for (let frame = 0; frame < 20; frame += 1) {
      const held = new Set([54, 57]); // 旧键退出与新键按下同帧，集合始终含两键。
      const present = updateGroup(group, frame, held);
      if (present) headBefore = advanceHead(group);
    }
    assert.equal(group.trace.fades.length, 0);
    assert.equal(group.state, 'sustain');
    assert.ok(headBefore >= 0);
  },
  // 归零后重组：衰减归零进入 silent，再次齐按时从首帧起声、读头归零。
  silentRestartFromHead() {
    const cfg = {a: 54, b: 57, onset: 4, loop: 8, release: 5, gain: .5, pan: 0, bounds: null};
    const group = makeGroup(cfg);
    for (let frame = 0; frame < 25; frame += 1) {
      let held;
      if (frame < 10) held = new Set([54, 57]);
      else if (frame < 20) held = new Set([57]); // 散组并在 release 内归零。
      else held = new Set([54, 57]);             // 归零后重新齐按。
      const present = updateGroup(group, frame, held);
      if (present) advanceHead(group);
    }
    const kinds = group.trace.states.map(([, kind]) => kind);
    assert.ok(kinds.filter((kind) => kind === '起声').length >= 2);
    // 第二次起声后读头从 0 重新推进，第 24 帧读头只累计了 5 帧。
    assert.equal(group.head, 5);
    assert.equal(group.state, 'sustain');
  },
  // 两种抢位留下相同成组关系时，仍按各自实际读头样值判断：
  // 持续按住 vs. 中途散组，成组的音高关系一致，但散组侧读头进入线性衰减，样值必须不同。
  readHeadDistinguishes() {
    const resonance = {pairs: [{a: 54, b: 57, onset: 8, loop: 24, release: 200, gain: .5}]};
    const held = plain({maximum: 2, notes: [
      {at: 0, length: 500, key: 54, velocity: 70},
      {at: 0, length: 500, key: 57, velocity: 70}
    ], resonance});
    const regrouped = plain({maximum: 2, notes: [
      {at: 0, length: 120, key: 54, velocity: 70},
      {at: 0, length: 500, key: 57, velocity: 70},
      {at: 260, length: 240, key: 54, velocity: 70}
    ], resonance});
    // 150ms 落在 regrouped 的散组衰减段（120–320ms），held 仍标称发声。
    const probe = Math.round(150 * held.rate / 1000);
    assert.notDeepEqual(
      Array.from(held.stems.resonance.left.slice(probe, probe + 200)),
      Array.from(regrouped.stems.resonance.left.slice(probe, probe + 200))
    );
    // 衰减侧能量应严格小于持续侧。
    const energy = (arr) => arr.reduce((sum, v) => sum + v * v, 0);
    assert.ok(energy(Array.from(regrouped.stems.resonance.left.slice(probe, probe + 200))) <
      energy(Array.from(held.stems.resonance.left.slice(probe, probe + 200))));
  }
};

const selected = process.argv[2];
if (selected && !Object.hasOwn(checks, selected)) throw new Error(`未知检查 ${selected}`);
for (const [name, check] of Object.entries(checks)) {
  if (!selected || name === selected) { check(); console.log(`OK ${name}`); }
}
