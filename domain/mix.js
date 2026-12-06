import {pickRegion} from './mapping.js';
import {makeVoice,readVoice,voiceEnded} from './voice.js';
import {eviction} from './voice-budget.js';
import {meter} from './peak.js';
import {parseTuning,solveTuning,TuningError} from './tuning.js';
import {scoreLength,scheduleScore,heldKeysAtFrame} from './schedule.js';
import {renderScheduled} from './render-schedule.js';

function mixLegacy({rate,maximum,regions,notes,length}) {
  const left=new Float32Array(length), right=new Float32Array(length), trace=[], active=[];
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
      left[frame]+=sample*voice.gains[0]; right[frame]+=sample*voice.gains[1];
    }
  }
  return {left,right,rate,trace,metrics:meter(left,right)};
}

function mixTuned({rate,maximum,regions,notes,length,tuningInput}) {
  const tuning=parseTuning(tuningInput,maximum);
  if (!tuning) return mixLegacy({rate,maximum,regions,notes,length});

  const schedule=scheduleScore({rate,maximum,regions,notes,length});

  const acquired=new Set();
  for (const list of schedule.frameVoices) for (const voice of list) acquired.add(voice);
  const nonLoop=[...acquired].filter((voice)=>voice.region.sample.loop==null);
  if (nonLoop.length>0) {
    const details=nonLoop.map((voice)=>
      `样本「${voice.region.sample.id}」/音高 ${voice.note.key}/起帧 ${voice.trace.start}`
    ).join('；');
    throw new TuningError(`整音分微调仅支持循环来料；实际获位的非循环来料须停交并说明：${details}`);
  }

  const frameKeys=schedule.frameVoices.map((_,frame)=>heldKeysAtFrame(schedule.frameVoices,frame));
  const plan=solveTuning({length,frameKeys,tuning});
  const rendered=renderScheduled({rate,schedule,plan});
  plan.frames.forEach((frame,index)=>{ frame.tails=rendered.tails[index]; });

  return {
    left:rendered.left,
    right:rendered.right,
    rate,
    trace:schedule.trace,
    metrics:rendered.metrics,
    tuning:plan
  };
}

export function mix({rate,maximum,regions,notes,tuning=null,frames}) {
  const length=scoreLength({rate,notes,regions,frames});
  if (tuning==null || tuning.enabled===false) {
    return mixLegacy({rate,maximum,regions,notes,length});
  }
  return mixTuned({rate,maximum,regions,notes,length,tuningInput:tuning});
}
