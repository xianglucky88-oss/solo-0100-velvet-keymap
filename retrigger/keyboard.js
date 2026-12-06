// Per-route key tracking.  Empty-key time starts at the release of the last
// still-down route, never at the first finger/finger route release.

export function msToFrames(ms, rate) {
  return Math.round((Number(ms) / 1000) * rate);
}

function normalizeEvent(event, index, rate) {
  const frame = Number.isInteger(event.frame)
    ? event.frame
    : msToFrames(event.atMs ?? event.timeMs ?? 0, rate);
  return {
    seq: Number.isInteger(event.seq) ? event.seq : index,
    frame,
    key: event.key,
    lane: event.lane ?? event.route ?? `route-${index}`,
    type: event.type ?? (event.kind === 'up' ? 'up' : 'down'),
    velocity: event.velocity ?? 100,
    sourceIndex: index
  };
}

export function trackKeyboard(inputEvents, options = {}) {
  const rate = options.rate ?? 16000;
  const resetFrames = Number.isInteger(options.resetFrames)
    ? options.resetFrames
    : msToFrames(options.resetMs ?? 80, rate);
  const shortMaxFrames = Number.isInteger(options.shortMaxFrames)
    ? options.shortMaxFrames
    : msToFrames(options.shortMaxMs ?? 260, rate);
  const packageFor = options.signedPackageFor ?? (() => null);

  const events = inputEvents
    .map((e, i) => normalizeEvent(e, i, rate))
    .sort((a, b) => a.frame - b.frame || a.seq - b.seq || a.sourceIndex - b.sourceIndex);

  const keys = new Map();
  const decisions = [];
  const releases = [];
  const warnings = [];

  const stateFor = (key) => {
    if (!keys.has(key)) {
      keys.set(key, {
        key,
        lanes: new Map(),
        lastReleaseFrame: null,
        lastReleaseSeq: null,
        firstDownFrame: null,
        downCount: 0,
        releaseCount: 0
      });
    }
    return keys.get(key);
  };

  for (const event of events) {
    const state = stateFor(event.key);
    if (event.type === 'up') {
      const route = state.lanes.get(event.lane);
      if (!route) {
        warnings.push({code: 'unknown-release', key: event.key, lane: event.lane, frame: event.frame, seq: event.seq});
      } else {
        route.upFrame = event.frame;
        route.upSeq = event.seq;
        state.lanes.delete(event.lane);
      }
      state.releaseCount += 1;
      const release = {
        seq: event.seq, frame: event.frame, timeMs: event.frame * 1000 / rate,
        key: event.key, lane: event.lane,
        remainingLanes: [...state.lanes.keys()]
      };
      releases.push(release);
      if (state.lanes.size === 0) {
        state.lastReleaseFrame = event.frame;
        state.lastReleaseSeq = event.seq;
        release.startedEmptyKey = true;
      } else {
        release.startedEmptyKey = false;
      }
      continue;
    }

    const occupiedBefore = [...state.lanes.keys()];
    const wasOccupied = state.lanes.size > 0;
    state.downCount += 1;
    if (state.firstDownFrame === null) state.firstDownFrame = event.frame;

    const base = {
      seq: event.seq,
      sourceIndex: event.sourceIndex,
      frame: event.frame,
      timeMs: event.frame * 1000 / rate,
      key: event.key,
      lane: event.lane,
      velocity: event.velocity,
      occupiedLanesBefore: occupiedBefore,
      resetFrames,
      shortMaxFrames
    };

    if (wasOccupied) {
      decisions.push({
        ...base,
        classification: 'overlap-occupancy',
        audible: false,
        voice: null,
        gapFrames: null,
        reason: '同键已有其他按路保持按下；本次下压只占键，不击弦'
      });
    } else if (state.lastReleaseFrame === null) {
      decisions.push({
        ...base,
        classification: 'first',
        audible: true,
        voice: 'normal',
        gapFrames: null,
        reason: '该键第一路按下，使用普通样本'
      });
    } else {
      const gapFrames = event.frame - state.lastReleaseFrame;
      const inResetWindow = gapFrames >= resetFrames && gapFrames <= shortMaxFrames;
      const pkg = inResetWindow ? packageFor(event.key, {gapFrames, frame: event.frame}) : null;
      if (gapFrames < resetFrames) {
        decisions.push({
          ...base,
          classification: 'early-occupancy',
          audible: false,
          voice: null,
          gapFrames,
          gapMs: gapFrames * 1000 / rate,
          inResetWindow: false,
          reason: '空键时长未满复位时长；下压不击弦但占键，空键计时改由本次抬起后的最后一路抬起重新起算'
        });
      } else if (inResetWindow && pkg?.status === 'signed') {
        decisions.push({
          ...base,
          classification: 'retrigger',
          audible: true,
          voice: 'fragment',
          gapFrames,
          gapMs: gapFrames * 1000 / rate,
          inResetWindow: true,
          packageId: pkg.id,
          calibration: pkg.calibration,
          fragment: pkg.fragment,
          reason: '空键时长含两端落在复位至短间隔上限之间，且来料校准已签用；新声片段首帧对齐实际复击'
        });
      } else {
        decisions.push({
          ...base,
          classification: 'normal-reset',
          audible: true,
          voice: 'normal',
          gapFrames,
          gapMs: gapFrames * 1000 / rate,
          inResetWindow,
          packageStatus: inResetWindow ? pkg?.status ?? 'missing' : null,
          reason: inResetWindow
            ? `时间窗内但复击来料未签用（${pkg?.status ?? 'missing'}）；其他已复位击键使用普通样本`
            : '空键时长超过短间隔上限，属于已复位击键，使用普通样本'
        });
      }
    }

    state.lanes.set(event.lane, {
      lane: event.lane,
      downFrame: event.frame,
      downSeq: event.seq,
      velocity: event.velocity
    });
  }

  return {
    rate,
    resetFrames,
    shortMaxFrames,
    decisions,
    releases,
    warnings,
    keyStates: [...keys.values()].map(s => ({
      key: s.key,
      firstDownFrame: s.firstDownFrame,
      lastReleaseFrame: s.lastReleaseFrame,
      lastReleaseSeq: s.lastReleaseSeq,
      activeLanes: [...s.lanes.keys()],
      downCount: s.downCount,
      releaseCount: s.releaseCount
    }))
  };
}

export function soundDecisions(track) {
  return track.decisions.filter(d => d.audible);
}
