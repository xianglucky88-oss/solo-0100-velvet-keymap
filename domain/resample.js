import {wrap} from './sample-loop.js';
export function takeSample(source, position) {
  const index=Math.floor(position);
  if (index>=source.pcm.length) return 0;
  const next=wrap(index+1,source.loop);
  const first=source.pcm[index];
  return first+((source.pcm[next]??0)-first)*(position-index);
}
