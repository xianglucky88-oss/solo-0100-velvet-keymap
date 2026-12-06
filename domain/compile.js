import {integer,number,version} from '../core/validation.js';
import {loadSamples} from './samples.js';
import {regions} from './regions.js';
import {loadNotes} from './note-score.js';
import {mix} from './mix.js';
export function renderScore(input) {
  version(input);
  const rate=integer(input.rate,8000,48000,'输出采样率');
  const maximum=integer(input.maximum,1,12,'复音位');
  const ceiling=input.ceiling==null?null:number(input.ceiling,1/32768,1,'限幅');
  return mix({rate,maximum,ceiling,regions:regions(input.regions,loadSamples(input.samples)),notes:loadNotes(input.notes,rate)});
}
