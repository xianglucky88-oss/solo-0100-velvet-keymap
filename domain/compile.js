import {integer,version} from '../core/validation.js';
import {loadSamples} from './samples.js';
import {regions} from './regions.js';
import {loadNotes} from './note-score.js';
import {mix} from './mix.js';
import {renderHandsScore} from './hands-mix.js';
export function renderScore(input) {
  version(input);
  const rate=integer(input.rate,8000,48000,'输出采样率');
  const maximum=integer(input.maximum,1,12,'复音位');
  if (Array.isArray(input?.strikes)) return renderHandsScore({...input, rate, maximum});
  return mix({rate,maximum,regions:regions(input.regions,loadSamples(input.samples)),notes:loadNotes(input.notes,rate)});
}
