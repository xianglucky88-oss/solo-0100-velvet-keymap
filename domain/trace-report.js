export function report({trace,metrics,rate,left,tuning=null}) {
  return {sampleRate:rate,frames:left.length,...metrics,voices:trace,tuning};
}
