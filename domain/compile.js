import {integer,version} from '../core/validation.js';
import {loadSamples} from './samples.js';
import {regions} from './regions.js';
import {loadNotes} from './note-score.js';
import {mix} from './mix.js';
export function renderScore(input) {
  version(input);
  const rate=integer(input.rate,8000,48000,'输出采样率');
  const maximum=integer(input.maximum,1,12,'复音位');
  const requestedFrames=input.frames ?? input.outputFrames;
  const frames=requestedFrames===undefined ? undefined : integer(requestedFrames,1,1_000_000,'输出帧数');
  return mix({
    rate,
    maximum,
    regions:regions(input.regions,loadSamples(input.samples)),
    notes:loadNotes(input.notes,rate),
    tuning:input.tuning ?? null,
    frames
  });
}
