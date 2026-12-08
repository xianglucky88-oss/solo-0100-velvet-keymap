export function demo() {
  const sampled = (id, attack, partials) => ({
    id, root: 57, rate: 8000, loop: [48, 248],
    pcm: Array.from({length: 264}, (_, i) => Math.round(14000 * Math.min(1, i / attack) *
      (Math.sin(i * Math.PI * 2 * 11 / 200) + partials * Math.sin(i * Math.PI * 4 * 11 / 200))))
  });
  const region = {low: 45, high: 80, soft: 1, hard: 74, gain: .9, pan: -.42, attack: 35, decay: 90, sustain: .65, release: 145};
  return {
    version: 1, rate: 16000, maximum: 3,
    samples: [sampled('毡弦', 32, .12), sampled('明弦', 10, .4)],
    regions: [
      {...region, sample: '毡弦'},
      {...region, soft: 75, hard: 127, sample: '明弦', pan: .5, attack: 12}
    ],
    notes: [54, 57, 61, 66, 69, 62, 59, 57, 54].map((key, i) =>
      ({at: i * 165, length: 420, key, velocity: i % 2 === 0 ? 68 : 99})),
    resonance: {
      pairs: [
        {a: 54, b: 57, onset: 8, loop: 60, release: 160, gain: .45, pan: -.15},
        {a: 57, b: 61, onset: 10, loop: 72, release: 180, gain: .4, pan: .2,
          bounds: {left: [-1, 1], right: [-1, 1]}}
      ],
      continuity: [
        {interval: [180, 360], pair: [54, 57]}
      ],
      protected: [
        {interval: [0, 220], key: 54}
      ]
    }
  };
}
