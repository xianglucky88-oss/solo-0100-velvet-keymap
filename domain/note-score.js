import {integer, list} from '../core/validation.js';
export function loadNotes(input,rate) {
  return list(input,0,80,'音符').map((note,id)=>{
    const start=integer(note.at,0,7000,'起拍毫秒');
    const length=integer(note.length,10,1000,'音长毫秒');
    return {id,start:Math.round(start*rate/1000),end:Math.round((start+length)*rate/1000),key:integer(note.key,0,127,'音高'),velocity:integer(note.velocity,1,127,'力度')};
  }).sort((a,b)=>a.start-b.start||a.id-b.id);
}
