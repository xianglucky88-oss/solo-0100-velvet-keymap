import {panGains} from './pan.js';
import {phaseIncrement} from './pitch.js';
import {envelope, envelopeGain} from './envelope.js';
import {takeSample} from './resample.js';
import {wrap} from './sample-loop.js';
export function makeHead(note,region,rate,weight) {
  const env=envelope(region.envelope,rate);
  return {note,region,env,gains:panGains(region.pan),position:0,increment:phaseIncrement(note,region.sample,rate),deadline:note.end+env.release,strength:region.gain*note.velocity/127*weight/100};
}
export function headEnded(head,frame) {
  return frame>=head.deadline || (!head.region.sample.loop && head.position>=head.region.sample.pcm.length);
}
export function readHead(head,frame) {
  const source=head.region.sample;
  const sample=takeSample(source,head.position)*head.strength*envelopeGain(head.env,head,frame);
  head.position=wrap(head.position+head.increment,source.loop);
  return sample;
}
