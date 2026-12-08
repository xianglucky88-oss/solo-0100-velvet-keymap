export function report({trace, metrics, rate, left, groups, allocation, continuity}) {
  return {
    sampleRate: rate,
    frames: left.length,
    ...metrics,
    voices: trace,
    groups: (groups ?? []).map((group) => ({
      pair: group.pair,
      start: group.start,
      end: group.end,
      presentFrames: group.presentFrames,
      fadeFrames: group.fadeFrames,
      fades: group.fades,
      boundsRejected: group.boundsRejected
    })),
    allocation,
    continuity
  };
}
