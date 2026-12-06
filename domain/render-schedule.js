import {phaseIncrement} from './pitch.js';
import {readVoice} from './voice.js';
import {meter} from './peak.js';

export function renderScheduled({rate,schedule,plan}) {
  const {length,frameVoices}=schedule;
  const left=new Float32Array(length);
  const right=new Float32Array(length);
  const tails=Array.from({length},()=>[]);
  const allVoices=new Set();

  for (const list of frameVoices) {
    for (const voice of list) allVoices.add(voice);
  }
  // 调度阶段按无偏差读头推进过位置；正式渲染从每个声部的零位置开始。
  for (const voice of allVoices) {
    voice.position=0;
    voice.lastCents=0;
  }

  for (let frame=0; frame<length; frame+=1) {
    const deviations=plan.frames[frame]?.deviations ?? {};
    for (const voice of frameVoices[frame] ?? []) {
      const held=frame < voice.note.end;
      let cents;
      if (held) {
        cents=deviations[voice.note.key] ?? 0;
        voice.lastCents=cents;
      } else {
        // 松键后的尾音继续使用该声部最后一个偏差。
        cents=voice.lastCents;
        tails[frame].push({noteId:voice.note.id,key:voice.note.key,cents});
      }
      voice.increment=phaseIncrement(voice.note,voice.region.sample,rate,cents);
      const sample=readVoice(voice,frame);
      left[frame]+=sample*voice.gains[0];
      right[frame]+=sample*voice.gains[1];
    }
  }

  return {left,right,metrics:meter(left,right),tails};
}
