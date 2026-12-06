import {
  rat, parseRat, ratCmp, ratEq, ratKey, ratToNumber, formatRat
} from './rational.js';

function channelAt(channels, c, i) {
  const ch = channels[c];
  if (!ch) throw new Error(`缺少第 ${c} 声道`);
  const v = ch[i];
  if (v === undefined) throw new Error(`声道 ${c} 帧 ${i} 越界`);
  return typeof v === 'bigint' ? v : BigInt(Math.trunc(Number(v)));
}

function intervalValid(interval, length) {
  return interval && Number.isInteger(interval.start) && Number.isInteger(interval.end) &&
    interval.start >= 0 && interval.end > interval.start && interval.end <= length;
}

function resolveOffsets(pkg) {
  const a = pkg.alignment ?? {};
  if (Number.isInteger(pkg.offset)) return [pkg.offset];
  if (Number.isInteger(a.offset)) return [a.offset];
  const candidates = pkg.offsetCandidates ?? a.offsetCandidates;
  if (Array.isArray(candidates)) return [...new Set(candidates.map(Number).filter(Number.isInteger))].sort((x, y) => x - y);
  const range = pkg.offsetRange ?? a.offsetRange;
  if (range && Number.isInteger(range.min) && Number.isInteger(range.max) && range.max >= range.min) {
    const out = [];
    for (let o = range.min; o <= range.max; o += 1) out.push(o);
    return out;
  }
  throw new Error('来料必须给出整数 offset、offsetCandidates 或 offsetRange');
}

function gainRangeOf(pkg) {
  const r = pkg.gainRange ?? pkg.calibration?.gainRange;
  if (!r) throw new Error('来料必须给出正有理增益范围 gainRange');
  const min = parseRat(r.min ?? r.minGain ?? r.lower);
  const max = parseRat(r.max ?? r.maxGain ?? r.upper);
  if (min.n <= 0n || max.n <= 0n || ratCmp(min, max) > 0) {
    throw new Error('增益范围必须为正且下界不大于上界');
  }
  return {min, max};
}

// Exact Chebyshev/minimax fit of y_i ~= g*x_i over rational g.
// The maximum of |y-gx| is a convex piecewise-linear function; its minimum is
// at a range boundary, a residual cusp, or an intersection of two branches.
function minimizeGain(observations, range) {
  const candidates = new Map();
  const add = (g) => {
    if (g.n <= 0n || ratCmp(g, range.min) < 0 || ratCmp(g, range.max) > 0) return;
    candidates.set(ratKey(g), g);
  };
  add(range.min);
  add(range.max);

  for (const o of observations) {
    if (o.x !== 0n) add(rat(o.y, o.x)); // y/x: cusp of |y-gx|
  }
  for (let i = 0; i < observations.length; i += 1) {
    const a = observations[i];
    for (let j = i + 1; j < observations.length; j += 1) {
      const b = observations[j];
      let den = a.x - b.x;
      if (den !== 0n) add(rat(a.y - b.y, den)); // r_i = r_j
      den = a.x + b.x;
      if (den !== 0n) add(rat(a.y + b.y, den)); // r_i = -r_j
    }
  }

  const scored = [];
  for (const g of candidates.values()) {
    let maxErrorNumerator = 0n;
    let worst = null;
    for (const o of observations) {
      const signedNumerator = g.d * o.y - g.n * o.x; // residual * g.d
      const abs = signedNumerator < 0n ? -signedNumerator : signedNumerator;
      if (abs > maxErrorNumerator) {
        maxErrorNumerator = abs;
        worst = o;
      }
    }
    const value = rat(maxErrorNumerator, g.d);
    scored.push({g, value, worst});
  }
  scored.sort((a, b) => ratCmp(a.value, b.value) || ratCmp(a.g, b.g));
  const bestValue = scored[0]?.value ?? rat(0n, 1n);
  const best = scored.filter(s => ratEq(s.value, bestValue)).map(s => ({g: s.g, value: s.value, worst: s.worst}));
  return {best, value: bestValue, candidateCount: scored.length};
}

function deriveSegment(pkg, calibration) {
  const segment = pkg.segment;
  const {live, control} = pkg;
  const length = segment.end - segment.start;
  const channels = [];
  for (let c = 0; c < live.channels.length; c += 1) {
    const out = new Float64Array(length);
    for (let j = 0; j < length; j += 1) {
      const t = segment.start + j;
      const k = t + calibration.offset;
      const y = channelAt(live.channels, c, t);
      const x = channelAt(control.channels, c, k);
      const numerator = calibration.g.d * y - calibration.g.n * x;
      out[j] = Number(numerator) / Number(calibration.g.d);
    }
    channels.push(out);
  }
  return channels;
}

function summarizeCalibration(cal) {
  return {
    offset: cal.offset,
    gain: formatRat(cal.g),
    gainKey: ratKey(cal.g),
    gainNumber: ratToNumber(cal.g),
    minResidualPcm: formatRat(cal.value),
    minResidualNumber: ratToNumber(cal.value),
    minResidualNormalized: ratToNumber(cal.value) / 32768
  };
}

function findFirstSegmentDifference(segments) {
  const frameCount = segments[0][0].length;
  const channelCount = segments[0].length;
  for (let frame = 0; frame < frameCount; frame += 1) {
    for (let channel = 0; channel < channelCount; channel += 1) {
      const values = segments.map(s => s[channel][frame]);
      for (let a = 0; a < values.length; a += 1) {
        for (let b = a + 1; b < values.length; b += 1) {
          if (!Object.is(values[a], values[b])) {
            return {
              segmentFrame: frame,
              channel,
              values,
              calibrationA: a,
              calibrationB: b
            };
          }
        }
      }
    }
  }
  return null;
}

export function calibrateRetriggerPackage(input) {
  const pkg = input;
  const errors = [];
  if (!pkg.live?.channels || !pkg.control?.channels) throw new Error('来料必须包含 live 与 control 多声道帧数组');
  if (pkg.live.channels.length !== pkg.control.channels.length || pkg.live.channels.length < 1) {
    throw new Error('实录与对照的声道数必须相同且至少一声道');
  }
  const liveFrames = pkg.live.frames ?? pkg.live.channels[0].length;
  const controlFrames = pkg.control.frames ?? pkg.control.channels[0].length;
  for (const ch of pkg.live.channels) if (ch.length !== liveFrames) throw new Error('live 声道长度不一致');
  for (const ch of pkg.control.channels) if (ch.length !== controlFrames) throw new Error('control 声道长度不一致');

  const witnessWindows = pkg.witnessWindows?.length ? pkg.witnessWindows : (pkg.witness ? [pkg.witness] : []);
  if (!witnessWindows.length) throw new Error('来料必须给出旧振见证窗 witness 或 witnessWindows');
  for (const w of witnessWindows) {
    if (!intervalValid(w, liveFrames)) throw new Error(`见证窗无效: ${JSON.stringify(w)}`);
  }
  if (!intervalValid(pkg.segment, liveFrames)) throw new Error(`新声片段无效: ${JSON.stringify(pkg.segment)}`);

  const range = gainRangeOf(pkg);
  const limit = parseRat(pkg.residualLimit ?? pkg.residualLimitPcm ?? 0);
  if (limit.n < 0n) throw new Error('残差上限不能为负');
  const offsets = resolveOffsets(pkg);

  const offsetResults = [];
  const coverageRejected = [];
  for (const offset of offsets) {
    let covered = true;
    const bad = [];
    const check = (interval, name) => {
      const controlStart = interval.start + offset;
      const controlEnd = interval.end + offset;
      if (controlStart < 0 || controlEnd > controlFrames) {
        covered = false;
        bad.push({name, interval, controlInterval: {start: controlStart, end: controlEnd}});
      }
    };
    witnessWindows.forEach((w, i) => check(w, `witness-${i}`));
    check(pkg.segment, 'segment');
    if (!covered) {
      coverageRejected.push({offset, bad});
      continue;
    }

    const observations = [];
    for (const w of witnessWindows) {
      for (let t = w.start; t < w.end; t += 1) {
        const k = t + offset;
        for (let c = 0; c < pkg.live.channels.length; c += 1) {
          observations.push({
            t, k, channel: c,
            y: channelAt(pkg.live.channels, c, t),
            x: channelAt(pkg.control.channels, c, k)
          });
        }
      }
    }
    const fit = minimizeGain(observations, range);
    offsetResults.push({
      offset,
      candidateCount: fit.candidateCount,
      best: fit.best.map(b => ({offset, g: b.g, value: b.value, worst: b.worst}))
    });
  }

  if (!offsetResults.length) {
    return {
      id: pkg.id ?? 'retrigger-package',
      status: 'no-coverage',
      accepted: false,
      reason: '没有任何整数偏移能完整覆盖全部见证窗和新声片段',
      coverageRejected,
      errors
    };
  }

  let globalValue = offsetResults[0].best[0].value;
  for (const r of offsetResults) for (const c of r.best) {
    if (ratCmp(c.value, globalValue) < 0) globalValue = c.value;
  }
  const optimal = offsetResults.flatMap(r => r.best).filter(c => ratEq(c.value, globalValue));
  const residualOk = ratCmp(globalValue, limit) <= 0;
  const calibrationSummaries = optimal.map(summarizeCalibration);

  const baseReport = {
    id: pkg.id ?? 'retrigger-package',
    rate: pkg.rate,
    channels: pkg.live.channels.length,
    offsetsConsidered: offsets,
    coverageRejected,
    offsetResults: offsetResults.map(r => ({
      offset: r.offset,
      candidateCount: r.candidateCount,
      best: r.best.map(summarizeCalibration)
    })),
    minResidual: summarizeCalibration({offset: optimal[0].offset, g: optimal[0].g, value: globalValue}),
    residualLimit: formatRat(limit),
    residualOk,
    optimalCalibrations: calibrationSummaries
  };

  if (!residualOk) {
    return {
      ...baseReport,
      status: 'rejected-residual',
      accepted: false,
      reason: `最小见证最大绝对残差 ${formatRat(globalValue)} 超过上限 ${formatRat(limit)}，停用复击来料`
    };
  }

  const segments = optimal.map(cal => deriveSegment(pkg, cal));
  const firstDifference = findFirstSegmentDifference(segments);
  if (firstDifference) {
    const a = optimal[firstDifference.calibrationA];
    const b = optimal[firstDifference.calibrationB];
    const diffReport = {
      ...firstDifference,
      values: firstDifference.values.map(v => Number(v)),
      calibrationA: summarizeCalibration(a),
      calibrationB: summarizeCalibration(b),
      explanation: `首处差异位于新声片段第 ${firstDifference.segmentFrame} 帧（实录材料第 ${pkg.segment.start + firstDifference.segmentFrame} 帧）第 ${firstDifference.channel + 1} 声道；` +
        `校准 A 为偏移 ${a.offset}、增益 ${formatRat(a.g)}，校准 B 为偏移 ${b.offset}、增益 ${formatRat(b.g)}，` +
        `二者见证最小最大绝对残差均为 ${formatRat(globalValue)}。` +
        `导出新声在该点分别为 ${firstDifference.values[firstDifference.calibrationA]} 与 ${firstDifference.values[firstDifference.calibrationB]}（削顶、量化前），因此校准不唯一且输出不一致，按规则停用。`
    };
    return {
      ...baseReport,
      status: 'ambiguous',
      accepted: false,
      reason: '存在等优校准，但所有最优校准不能导出完全相同的逐帧逐声道新声',
      firstDifference: diffReport,
      candidateSegments: segments
    };
  }

  return {
    ...baseReport,
    status: 'signed',
    accepted: true,
    calibration: calibrationSummaries[0],
    fragment: segments[0],
    fragmentLength: pkg.segment.end - pkg.segment.start,
    outputEquivalentAcrossOptima: optimal.length > 1,
    reason: optimal.length === 1
      ? '唯一最优校准满足残差上限，导出的新声签用'
      : '多个最优校准导出了完全相同的逐帧逐声道新声，可签用'
  };
}
