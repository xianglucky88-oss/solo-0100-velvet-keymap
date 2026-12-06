// 与任务说明对应的可重跑调律样例。所有数值均为普通 JSON 数据，供检查和界面载入。
const sourcePcm = (length = 241) => Array.from({length}, (_, index) => index * 100);

function sample(id, root, pcm = sourcePcm(), loop = [0, pcm.length]) {
  return {id, root, rate: 8000, pcm, loop};
}

function region(key, sampleId, pan, release = 0) {
  return {
    sample: sampleId,
    low: key,
    high: key,
    soft: 1,
    hard: 127,
    gain: 1,
    pan,
    attack: 0,
    decay: 0,
    sustain: 1,
    release
  };
}

export function tuningAcceptanceScenario() {
  const pcm = sourcePcm(241);
  return {
    version: 1,
    rate: 8000,
    maximum: 3,
    frames: 512,
    samples: [
      sample('C', 60, pcm, [0, pcm.length]),
      sample('E', 64, pcm, [0, pcm.length]),
      sample('G', 67, pcm, [0, pcm.length])
    ],
    regions: [
      region(60, 'C', -1, 1),
      region(64, 'E', 1, 0),
      region(67, 'G', -1, 0)
    ],
    notes: [
      {id: 'C', at: 0, length: 10, key: 60, velocity: 127},
      {id: 'E', at: 0, length: 30, key: 64, velocity: 127},
      {id: 'G', at: 0, length: 30, key: 67, velocity: 127}
    ],
    tuning: {
      maxCents: 3,
      step: 1,
      targets: [
        {low: 60, high: 64, cents: 2, weight: 1},
        {low: 64, high: 67, cents: 1, weight: 1},
        {low: 60, high: 67, cents: 3, weight: 1}
      ],
      anchors: [
        {key: 60, from: 0, to: 79, cents: 0},
        {key: 64, frame: 80, cents: 0}
      ]
    }
  };
}

export function tuningConflictScenario() {
  const input = JSON.parse(JSON.stringify(tuningAcceptanceScenario()));
  input.tuning.anchors = [
    {key: 60, from: 0, to: 79, cents: 0},
    {key: 64, frame: 79, cents: 1},
    {key: 64, frame: 80, cents: -1}
  ];
  return input;
}

export function tuningEvictionPhrase() {
  const pcm = sourcePcm(64);
  return {
    version: 1,
    rate: 8000,
    maximum: 3,
    frames: 32,
    samples: [
      sample('C', 60, pcm, [0, pcm.length]),
      sample('E', 64, pcm, [0, pcm.length]),
      sample('G', 67, pcm, [0, pcm.length]),
      sample('High', 72, pcm, [0, pcm.length])
    ],
    regions: [
      region(60, 'C', -1, 0),
      region(64, 'E', 0, 0),
      region(67, 'G', 0, 0),
      region(72, 'High', 0, 0)
    ],
    notes: [
      {id: 'C', at: 0, length: 100, key: 60, velocity: 127},
      {id: 'E', at: 1, length: 100, key: 64, velocity: 127},
      {id: 'G', at: 1, length: 100, key: 67, velocity: 127},
      {id: 'High', at: 2, length: 100, key: 72, velocity: 127}
    ],
    tuning: {maxCents: 12, step: 1, targets: [], anchors: []}
  };
}

export function tuningAnchoredEvictionPhrase() {
  const input = JSON.parse(JSON.stringify(tuningEvictionPhrase()));
  input.tuning.anchors = [{key: 60, frame: 16, cents: 0}];
  return input;
}
