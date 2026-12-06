import {pickRegion} from './mapping.js';
import {makeVoice,readVoice,voiceEnded} from './voice.js';
import {eviction} from './voice-budget.js';
import {meter} from './peak.js';
export function mix({rate, maximum, regions, notes}) {
  const length=Math.max(1,...notes.map(note=>note.end+Math.max(...regions.map(region=>Math.round(rate*region.envelope.release/1000)))));
  const left=new Float32Array(length), right=new Float32Array(length), mono=new Float32Array(length), trace=[], active=[];
  let next=0;
  for (let frame=0;frame<length;frame+=1) {
    for (let i=active.length-1;i>=0;i-=1) if (voiceEnded(active[i],frame)) {
      active[i].trace.exit=frame; active[i].trace.reason='自然结束'; active.splice(i,1);
    }
    while (notes[next]?.start===frame) {
      const note=notes[next++];
      const region=pickRegion(regions,note);
      if (!region) { trace.push({note:note.id,key:note.key,start:frame,exit:frame,reason:'未覆盖'}); continue; }
      if (active.length===maximum) {
        const [prior]=active.splice(eviction(active,frame),1);
        prior.trace.exit=frame; prior.trace.reason='复音淘汰';
      }
      const voice=makeVoice(note,region,rate);
      voice.trace={note:note.id,key:note.key,start:frame,sample:region.sample.id,exit:length,reason:'自然结束'};
      trace.push(voice.trace); active.push(voice);
    }
    for (const voice of active) {
      const sample=readVoice(voice,frame);
      mono[frame]+=sample;
      left[frame]+=sample*voice.gains[0]; right[frame]+=sample*voice.gains[1];
    }
  }
  return {left,right,mono,rate,trace,metrics:meter(left,right)};
}
