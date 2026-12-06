import {panGains} from './pan.js';
import {phaseIncrement} from './pitch.js';
import {envelope, envelopeGain} from './envelope.js';
import {takeSample} from './resample.js';
import {wrap} from './sample-loop.js';
export function makeVoice(note,region,rate) {
  const env=envelope(region.envelope,rate);
  return {note,region,env,gains:panGains(region.pan),position:0,increment:phaseIncrement(note,region.sample,rate),deadline:note.end+env.release,strength:region.gain*note.velocity/127};
}
export function voiceEnded(voice,frame) {
  return frame>=voice.deadline || (!voice.region.sample.loop && voice.position>=voice.region.sample.pcm.length);
}
export function advanceVoice(voice) {
  voice.position=wrap(voice.position+voice.increment,voice.region.sample.loop);
}
export function readVoice(voice,frame) {
  const source=voice.region.sample;
  const sample=takeSample(source,voice.position)*voice.strength*envelopeGain(voice.env,voice,frame);
  advanceVoice(voice);
  return sample;
}
