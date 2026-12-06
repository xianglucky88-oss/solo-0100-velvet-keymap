export function report({trace,metrics,rate,left,crossfade}) {
  return {sampleRate:rate,frames:left.length,...metrics,crossfade:crossfade??null,voices:trace};
}
