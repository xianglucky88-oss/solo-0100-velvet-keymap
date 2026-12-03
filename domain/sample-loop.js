import {integer, requireValue} from '../core/validation.js';
export function sampleLoop(input, length) {
  if (input == null) return null;
  requireValue(Array.isArray(input) && input.length === 2,'循环段须指定起点和排除的终点');
  return [integer(input[0],0,length-2,'循环起点'),integer(input[1],input[0]+2,length,'循环终点')];
}
export function wrap(position, loop) {
  return loop && position >= loop[1] ? loop[0] + (position-loop[0])%(loop[1]-loop[0]) : position;
}
