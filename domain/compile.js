import {integer,version} from '../core/validation.js';
import {loadSamples} from './samples.js';
import {regions} from './regions.js';
import {loadNotes} from './note-score.js';
import {mix} from './mix.js';
import {solveCrossfade} from './crossfade.js';
export function renderScore(input) {
  version(input);
  const rate=integer(input.rate,8000,48000,'输出采样率');
  const maximum=integer(input.maximum,1,12,'复音位');
  const bank=loadSamples(input.samples);
  const regionList=regions(input.regions,bank);
  const solved=input.crossfade==null ? null : solveCrossfade(input.crossfade,regionList,rate);
  const result=mix({rate,maximum,regions:regionList,notes:loadNotes(input.notes,rate),crossfade:solved});
  result.crossfade=solved ? {low:solved.lowRegion.sample.id,high:solved.highRegion.sample.id,soft:solved.soft,hard:solved.hard,step:solved.step,range:solved.range,key:solved.key,length:solved.length,weights:solved.table} : null;
  return result;
}
