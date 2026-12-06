import {pickLayers} from './mapping.js';
import {makeHead,readHead,headEnded} from './voice.js';
import {eviction} from './voice-budget.js';
import {meter} from './peak.js';
export function mix({rate, maximum, regions, notes, crossfade=null}) {
  const length=Math.max(1,...notes.map(note=>note.end+Math.max(...regions.map(region=>Math.round(rate*region.envelope.release/1000)))));
  const left=new Float32Array(length), right=new Float32Array(length), trace=[], active=[];
  let heads=0, next=0;
  for (let frame=0;frame<length;frame+=1) {
    for (let i=active.length-1;i>=0;i-=1) {
      const voice=active[i];
      for (let j=voice.heads.length-1;j>=0;j-=1) if (headEnded(voice.heads[j],frame)) {
        voice.heads.splice(j,1); heads-=1;
      }
      if (!voice.heads.length) {
        voice.trace.exit=frame; voice.trace.reason='自然结束'; active.splice(i,1);
      }
    }
    while (notes[next]?.start===frame) {
      const note=notes[next++];
      const layers=pickLayers(regions,crossfade,note);
      if (!layers.length) { trace.push({note:note.id,key:note.key,start:frame,exit:frame,reason:'未覆盖'}); continue; }
      if (layers.length>maximum) { trace.push({note:note.id,key:note.key,start:frame,exit:frame,reason:'容量不足'}); continue; }
      while (heads+layers.length>maximum) {
        const [prior]=active.splice(eviction(active,frame),1);
        heads-=prior.heads.length;
        prior.trace.exit=frame; prior.trace.reason='复音淘汰';
      }
      const voice={note,heads:layers.map(({region,weight})=>makeHead(note,region,rate,weight))};
      voice.trace={note:note.id,key:note.key,start:frame,sample:layers.length>1?layers.map(layer=>layer.region.sample.id):layers[0].region.sample.id,exit:length,reason:'自然结束'};
      trace.push(voice.trace); active.push(voice); heads+=layers.length;
    }
    for (const voice of active) {
      for (const head of voice.heads) {
        const sample=readHead(head,frame);
        left[frame]+=sample*head.gains[0]; right[frame]+=sample*head.gains[1];
      }
    }
  }
  return {left,right,rate,trace,metrics:meter(left,right)};
}
