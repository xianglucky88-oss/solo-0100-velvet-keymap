// Deterministic stereo renderer for keyboard decisions and signed
// retrigger fragments.  Voices already in the pool keep running; evicted
// voices are truncated at the eviction frame and never restored.

export function quantizeFloat16(x) {
  const v = Math.max(-1, Math.min(1, Number(x)));
  return Math.round(v * (v < 0 ? 32768 : 32767));
}

function asFloatChannel(channel) {
  if (channel instanceof Float64Array || channel instanceof Float32Array) {
    const out = new Float64Array(channel.length);
    for (let i = 0; i < channel.length; i += 1) out[i] = channel[i];
    return out;
  }
  const out = new Float64Array(channel.length);
  for (let i = 0; i < channel.length; i += 1) out[i] = channel[i] / 32768;
  return out;
}

export function renderAudition(track, options = {}) {
  const rate = options.rate ?? track.rate ?? 16000;
  const length = options.length ?? 8000;
  // Calibration fragments are exact PCM-code-domain Float64 values; normal
  // sources are Int16Array.  Normalize both to [-1, 1] before mixing.
  const masterGain = options.masterGain ?? 0.55;
  const budget = options.poolBudget ?? Number.POSITIVE_INFINITY;
  const normalSourceFor = options.normalSourceFor ?? (() => ({left: new Int16Array(1), right: new Int16Array(1)}));
  const mix = [new Float64Array(length), new Float64Array(length)];
  const active = [];
  const allVoices = [];
  const traces = [];
  const evictions = [];

  const voiceIdFor = options.voiceId ?? ((decision) => `voice-seq${decision.seq}-key${decision.key}`);

  for (const decision of track.decisions) {
    if (!decision.audible) continue;

    // Prune naturally finished tails before applying the pool budget.
    for (let i = active.length - 1; i >= 0; i -= 1) {
      const v = active[i];
      if (v.evictedAt === null && v.start + v.length <= decision.frame) {
        v.naturalEnd = true;
        active.splice(i, 1);
      }
    }

    let evictedVoice = null;
    if (Number.isFinite(budget) && active.length >= budget) {
      // Deterministic oldest-tail steal policy for the audition.
      let winner = 0;
      for (let i = 1; i < active.length; i += 1) {
        const a = active[i];
        const b = active[winner];
        if (a.start < b.start || (a.start === b.start && a.id < b.id)) winner = i;
      }
      evictedVoice = active.splice(winner, 1)[0];
      evictedVoice.evictedAt = decision.frame;
      evictedVoice.evictionReason = options.evictionReason ?? '复音池预算已满，最旧旧尾被抢';
      const event = {
        voiceId: evictedVoice.id,
        key: evictedVoice.key,
        startFrame: evictedVoice.start,
        evictedAtFrame: decision.frame,
        timeMs: decision.frame * 1000 / rate,
        reason: evictedVoice.evictionReason,
        renderedFramesBeforeEviction: Math.max(0, decision.frame - evictedVoice.start)
      };
      evictions.push(event);
      const trace = traces.find(t => t.voiceId === evictedVoice.id);
      if (trace) {
        trace.evictedAtFrame = decision.frame;
        trace.evictionReason = evictedVoice.evictionReason;
      }
    }

    let source;
    if (decision.voice === 'fragment') {
      if (!decision.fragment) throw new Error(`复击决策 ${decision.seq} 缺少已签片段`);
      const normalizePcmCodes = (channel) => Float64Array.from(channel, x => x / 32768);
      source = {
        left: normalizePcmCodes(decision.fragment[0]),
        right: normalizePcmCodes(decision.fragment[1] ?? decision.fragment[0])
      };
    } else {
      source = normalSourceFor(decision) ?? {left: new Int16Array(1), right: new Int16Array(1)};
    }
    const left = asFloatChannel(source.left);
    const right = asFloatChannel(source.right ?? source.left);
    const voice = {
      id: voiceIdFor(decision),
      decisionSeq: decision.seq,
      key: decision.key,
      classification: decision.classification,
      kind: decision.voice,
      start: decision.frame,
      length: left.length,
      left,
      right,
      gain: decision.voice === 'fragment' ? (options.fragmentGain ?? 0.95) : (options.normalGain ?? 0.9),
      evictedAt: null,
      naturalEnd: false
    };
    active.push(voice);
    allVoices.push(voice);
    traces.push({
      voiceId: voice.id,
      decisionSeq: decision.seq,
      key: decision.key,
      classification: decision.classification,
      kind: voice.kind,
      startFrame: voice.start,
      startMs: voice.start * 1000 / rate,
      sourceFrames: voice.length,
      naturalEndFrame: Math.min(length, voice.start + voice.length),
      evictedAtFrame: null,
      evictionReason: null,
      reason: decision.reason
    });
  }

  for (const voice of allVoices) {
    const stop = Math.min(
      length,
      voice.start + voice.length,
      voice.evictedAt === null ? Infinity : voice.evictedAt
    );
    for (let j = 0; voice.start + j < stop; j += 1) {
      const frame = voice.start + j;
      mix[0][frame] += voice.left[j] * voice.gain * masterGain;
      mix[1][frame] += voice.right[j] * voice.gain * masterGain;
    }
  }

  return {left: mix[0], right: mix[1], rate, length, traces, evictions, voices: allVoices};
}

export function concatenateStereo(renders, gapFrames = 800) {
  const total = renders.reduce((n, r) => n + r.length, 0) + gapFrames * (renders.length - 1);
  const left = new Float64Array(total);
  const right = new Float64Array(total);
  let offset = 0;
  const segments = [];
  for (const r of renders) {
    left.set(r.left, offset);
    right.set(r.right, offset);
    segments.push({name: r.name, startFrame: offset, endFrame: offset + r.length, startMs: offset * 1000 / r.rate});
    offset += r.length + gapFrames;
  }
  return {left, right, rate: renders[0]?.rate ?? 16000, length: total, segments};
}
