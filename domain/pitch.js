export function phaseIncrement(note, source, sampleRate) {
  return source.rate/sampleRate * 2**((note.key-source.root)/12);
}
