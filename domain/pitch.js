export function phaseIncrement(note, source, sampleRate, cents = 0) {
  const detune = Number.isFinite(cents) ? cents / 100 : 0;
  return source.rate / sampleRate * 2 ** ((note.key - source.root + detune) / 12);
}
