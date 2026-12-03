import {integer, list, requireValue, text} from '../core/validation.js';
import {pcmData} from './pcm.js';
import {sampleLoop} from './sample-loop.js';
export function loadSamples(entries) {
  const result=new Map();
  for (const entry of list(entries,1,24,'样本')) {
    const id=text(entry.id,'样本名');
    requireValue(!result.has(id),'样本名重复');
    const pcm=pcmData(entry);
    result.set(id,{id,pcm,rate:integer(entry.rate,8000,48000,'源采样率'), root:integer(entry.root,0,127,'根音'),loop:sampleLoop(entry.loop,pcm.length)});
  }
  return result;
}
