import {pickRegion} from './mapping.js';
import {makeVoice, readVoice, voiceEnded} from './voice.js';
import {meter} from './peak.js';
import {solveAllocation, buildProtectedAt} from './allocation.js';
import {loadResonance} from './resonance-config.js';
import {makeGroup, updateGroup, passesBounds, isPresent} from './resonance-group.js';
import {makeResonator, readResonance} from './resonance-voice.js';

function releaseTail(regions, rate) {
  return Math.max(...regions.map((region) => Math.round(rate * region.envelope.release / 1000)));
}

function resonanceTail(config, rate) {
  let tail = 0;
  for (const cfg of config.pairs.values()) {
    tail = Math.max(tail, cfg.onset + cfg.loop + cfg.release);
  }
  return tail + Math.round(rate / 8);
}

export function mix({rate, maximum, regions, notes, resonanceInput = {}}) {
  const config = loadResonance(resonanceInput, rate);
  const baseTail = releaseTail(regions, rate);
  const mainEnd = Math.max(1, ...notes.map((note) => note.end + baseTail));
  const length = Math.max(mainEnd, resonanceTail(config, rate));
  const left = new Float32Array(length), right = new Float32Array(length);
  const mainLeft = new Float32Array(length), mainRight = new Float32Array(length);
  const resoLeft = new Float32Array(length), resoRight = new Float32Array(length);

  const protectedAt = buildProtectedAt(config.protectedZones, length);
  const uncoveredTrace = [];
  for (const note of notes) {
    if (!pickRegion(regions, note)) {
      uncoveredTrace.push({note: note.id, key: note.key, start: note.start, exit: note.start, reason: '未覆盖'});
    }
  }
  const solution = solveAllocation({
    notes,
    protectedAt,
    maximum,
    length,
    admittable: (note) => Boolean(pickRegion(regions, note))
  });
  if (!solution.ok) {
    const failure = solution.earliestFailure;
    const error = new Error(`无解：第 ${failure} 帧（${(failure * 1000 / rate).toFixed(2)} ms）起无法满足必保区累计要求`);
    error.code = 'NO_FEASIBLE_ALLOCATION';
    error.frame = failure;
    throw error;
  }

  const decisionsByFrame = new Map();
  for (const decision of solution.decisions) {
    if (!decisionsByFrame.has(decision.frame)) decisionsByFrame.set(decision.frame, []);
    decisionsByFrame.get(decision.frame).push(decision);
  }

  const trace = uncoveredTrace.slice();
  const active = [];
  const noteById = new Map(notes.map((note) => [note.id, note]));

  // 为每个共鸣对建立独立状态机，并选用低音高键区实际命中的样本。
  const groups = [];
  for (const cfg of config.pairs.values()) {
    const probe = {key: cfg.a, velocity: 96};
    const region = pickRegion(regions, probe);
    if (!region) continue;
    groups.push(makeResonator(makeGroup(cfg), region, rate));
  }

  const groupTrace = groups.map((group) => group.trace);
  const groupFrames = groups.map(() => new Map());

  for (let frame = 0; frame < length; frame += 1) {
    // 自然结束的主音声部移出。
    for (let i = active.length - 1; i >= 0; i -= 1) {
      if (voiceEnded(active[i], frame)) {
        active[i].trace.exit = frame;
        active[i].trace.reason = '自然结束';
        active.splice(i, 1);
      }
    }

    // 按求解器决策接入新键；被牺牲的声部退出后永不复位。
    const decisions = decisionsByFrame.get(frame);
    if (decisions) {
      for (const decision of decisions) {
        const note = noteById.get(decision.noteId);
        const region = pickRegion(regions, note);
        if (decision.kind === 'steal') {
          const victimIndex = active.findIndex((voice) => voice.note.id === decision.stolen.noteId);
          if (victimIndex >= 0) {
            const [prior] = active.splice(victimIndex, 1);
            prior.trace.exit = frame;
            prior.trace.reason = '复音淘汰';
          }
        }
        const voice = makeVoice(note, region, rate);
        voice.trace = {note: note.id, key: note.key, start: frame, sample: region.sample.id,
          exit: length, reason: '自然结束', protected: protectedAt[frame] != null};
        trace.push(voice.trace);
        active.push(voice);
      }
    }

    // 实际获位且按住的键集合；同音只计一次。
    const heldKeys = new Set();
    for (const voice of active) {
      if (frame >= voice.note.start && frame < voice.note.end) heldKeys.add(voice.note.key);
    }

    // 主音。
    for (const voice of active) {
      const sample = readVoice(voice, frame);
      mainLeft[frame] += sample * voice.gains[0];
      mainRight[frame] += sample * voice.gains[1];
    }

    // 成组共鸣：不占位，状态机逐帧推进。
    for (let gi = 0; gi < groups.length; gi += 1) {
      const group = groups[gi];
      const present = updateGroup(group, frame, heldKeys);
      if (!present || !isPresent(group)) continue;
      const rendered = readResonance(group);
      // 混入主音前做左右声道样值范围检查；起声首帧不达标则该次起声静默。
      const allowed = passesBounds(group, frame, rendered.left, rendered.right);
      if (!allowed) continue;
      resoLeft[frame] += rendered.left;
      resoRight[frame] += rendered.right;
      groupFrames[gi].set(frame, [rendered.left, rendered.right, group.state, group.head]);
    }

    left[frame] = mainLeft[frame] + resoLeft[frame];
    right[frame] = mainRight[frame] + resoRight[frame];
  }

  for (const group of groups) {
    if (group.trace.end === null && group.lastPresentFrame >= 0) group.trace.end = group.lastPresentFrame + 1;
  }

  // 可指定必须连续成组的区间：区间内该组不得出现散组。
  const continuityViolations = [];
  for (const requirement of config.continuity) {
    for (const group of groups) {
      if (requirement.pair !== null && requirement.pair !== group.key) continue;
      const [lo, hi] = requirement.interval;
      for (const fadeFrame of group.trace.fades) {
        if (fadeFrame >= lo && fadeFrame < hi) {
          continuityViolations.push({pair: group.trace.pair, frame: fadeFrame, interval: requirement.interval});
        }
      }
    }
  }

  // 每组单独一条独奏轨道，用于单听与逐帧定位；样值取自主渲染快照，读头不二次推进。
  const solo = buildSoloStems(groups, groupFrames, length);

  return {
    left, right, rate, trace,
    metrics: meter(left, right),
    stems: {
      main: {left: mainLeft, right: mainRight},
      resonance: {left: resoLeft, right: resoRight}
    },
    solo,
    groups: groupTrace,
    allocation: {score: solution.score, decisions: solution.decisions},
    continuity: {requirements: config.continuity, violations: continuityViolations}
  };
}

function buildSoloStems(groups, groupFrames, length) {
  const stems = {};
  groups.forEach((group, gi) => {
    const soloLeft = new Float32Array(length), soloRight = new Float32Array(length);
    for (const [frame, [l, r]] of groupFrames[gi]) {
      soloLeft[frame] = l;
      soloRight[frame] = r;
    }
    stems[group.key] = {pair: group.trace.pair, left: soloLeft, right: soloRight,
      frames: [...groupFrames[gi].keys()].sort((a, b) => a - b)};
  });
  return stems;
}
