import {pickRegion} from './mapping.js';
import {makeVoice,voiceEnded,advanceVoice} from './voice.js';
import {eviction} from './voice-budget.js';

export function scoreLength({rate,notes,regions,frames}) {
  if (Number.isInteger(frames) && frames > 0) return frames;
  return Math.max(1,...notes.map((note) =>
    note.end + Math.max(...regions.map((region) => Math.round(rate * region.envelope.release / 1000)))
  ));
}

// 按旧规则先确定获位、淘汰和逐帧声部列表。调律求解不得改变这套获位结果。
export function scheduleScore({rate,maximum,regions,notes,length}) {
  const trace=[];
  const active=[];
  const frameVoices=[];
  let next=0;

  for (let frame=0; frame<length; frame+=1) {
    for (let i=active.length-1; i>=0; i-=1) {
      if (voiceEnded(active[i],frame)) {
        active[i].trace.exit=frame;
        active[i].trace.reason='自然结束';
        active.splice(i,1);
      }
    }

    while (notes[next]?.start===frame) {
      const note=notes[next++];
      const region=pickRegion(regions,note);
      if (!region) {
        trace.push({note:note.id,key:note.key,start:frame,exit:frame,reason:'未覆盖'});
        continue;
      }
      if (active.length===maximum) {
        const [prior]=active.splice(eviction(active,frame),1);
        prior.trace.exit=frame;
        prior.trace.reason='复音淘汰';
      }
      const voice=makeVoice(note,region,rate);
      voice.trace={note:note.id,key:note.key,start:frame,sample:region.sample.id,exit:length,reason:'自然结束'};
      trace.push(voice.trace);
      active.push(voice);
    }

    frameVoices[frame]=active.slice();
    for (const voice of active) advanceVoice(voice);
  }

  return {length,trace,frameVoices};
}

export function heldKeysAtFrame(frameVoices,frame) {
  const keys=new Set();
  for (const voice of frameVoices[frame] ?? []) {
    if (frame < voice.note.end) keys.add(voice.note.key);
  }
  return [...keys].sort((a,b)=>a-b);
}
