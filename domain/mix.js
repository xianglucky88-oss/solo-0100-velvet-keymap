import {pickRegion} from './mapping.js';
import {makeVoice,readVoice,voiceEnded} from './voice.js';
import {eviction} from './voice-budget.js';
import {meter} from './peak.js';
import {leadCandidate,planLeadIns} from './lead-plan.js';
export function mix({rate, maximum, regions, notes, ceiling=null}) {
  const length=Math.max(1,...notes.map(note=>note.end+Math.max(...regions.map(region=>Math.round(rate*region.envelope.release/1000)))));
  const left=new Float32Array(length), right=new Float32Array(length), trace=[], active=[];
  const rows=new Map(), assigned=[];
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
      rows.set(note.id,voice.trace);
      if (region.sample.lead<region.sample.strike) assigned.push({note,region});
    }
    for (const voice of active) {
      const sample=readVoice(voice,frame);
      left[frame]+=sample*voice.gains[0]; right[frame]+=sample*voice.gains[1];
    }
  }
  // 前导不占位：主音混完再按谱序为每击构造可选前导，撞击帧已从源撞击点分位、启包络。
  const candidates=assigned.map(({note,region})=>leadCandidate(note,region,rate));
  let kept;
  if (ceiling==null) kept=candidates.map(()=>true);
  else {
    const plan=planLeadIns(left,right,candidates,ceiling);
    if (plan.infeasible!==undefined) throw new Error(`第 ${plan.infeasible} 帧叠音越限：前缀无法合规`);
    kept=plan.kept;
  }
  candidates.forEach((candidate,index)=>{
    const row=rows.get(candidate.noteId);
    row.lead=kept[index]?candidate.weight:0;
    if (!kept[index]) return;
    row.onset=candidate.onset;
    for (let frame=candidate.start;frame<candidate.end;frame+=1) {
      left[frame]+=candidate.left[frame-candidate.start];
      right[frame]+=candidate.right[frame-candidate.start];
    }
  });
  return {left,right,rate,trace,metrics:meter(left,right)};
}
