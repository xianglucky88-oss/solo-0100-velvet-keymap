export function report({trace,metrics,rate,left}) {
  return {sampleRate:rate,frames:left.length,...metrics,voices:trace};
}
