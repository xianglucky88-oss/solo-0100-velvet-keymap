export function envelope(config, rate) {
  return {...config,attack:Math.round(config.attack*rate/1000),decay:Math.round(config.decay*rate/1000),release:Math.round(config.release*rate/1000)};
}
function held(env, age) {
  if (age < env.attack) return age/env.attack;
  if (age < env.attack+env.decay) return 1-(1-env.sustain)*(age-env.attack)/env.decay;
  return env.sustain;
}
export function envelopeGain(env, voice, frame) {
  const age=frame-voice.note.start;
  if (frame<voice.note.end) return held(env,age);
  if (!env.release) return 0;
  return held(env,voice.note.end-voice.note.start)*Math.max(0,1-(frame-voice.note.end)/env.release);
}
