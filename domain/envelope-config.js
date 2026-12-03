import {integer, number} from '../core/validation.js';
export function envelopeConfig(input) {
  return {attack:integer(input.attack,0,1000,'起音毫秒'),decay:integer(input.decay,0,1000,'衰减毫秒'),sustain:number(input.sustain,0,1,'保持幅度'),release:integer(input.release,0,1200,'释音毫秒')};
}
