import assert from 'node:assert/strict';

import {demo} from '../domain/demo.js';
import {renderScore} from '../domain/compile.js';
import {encodeWave} from '../domain/wave.js';
import {report} from '../domain/trace-report.js';
const asset=demo(), out=renderScore(asset);
const pcm16=(values)=>values.map(v=>Math.round(v*32768));
const struckRegion=(sample,key)=>({sample,low:key,high:key,soft:1,hard:127,gain:1,pan:-1,attack:0,decay:0,sustain:1,release:0});
const leadRow=(result,id)=>result.trace.find(row=>row.sample===id);
function leadAsset(second,notes) {
  return {version:1,rate:8000,maximum:4,ceiling:3/4,
    samples:[
      {id:'铺底',root:50,rate:8000,pcm:pcm16(Array.from({length:80},(_,i)=>i===14?9/16:1/16))},
      {id:'甲',root:60,rate:8000,strike:2,lead:0,pcm:pcm16([-3/8,1/2,0,0])},
      {id:'乙',root:61,rate:8000,strike:2,lead:0,pcm:pcm16([3/8,second,0,0])}],
    regions:[struckRegion('铺底',50),struckRegion('甲',60),struckRegion('乙',61)],
    notes:notes??[{at:0,length:10,key:50,velocity:127},{at:2,length:10,key:60,velocity:127},{at:2,length:10,key:61,velocity:127}]};
}
const checks={
  catalog(){assert.throws(()=>renderScore({...asset,samples:[asset.samples[0],asset.samples[0]]}),/重复/);},
  keymap(){assert.equal(out.trace[0].sample,'毡弦');assert.equal(out.trace[1].sample,'明弦');},
  hole(){const noKey=renderScore({...asset,notes:[{...asset.notes[0],key:1}]});assert.equal(noKey.trace[0].reason,'未覆盖');assert.equal(noKey.metrics.leftPeak,0);},
  loop(){const note={at:0,length:400,key:57,velocity:70};const held=renderScore({...asset,notes:[note]});assert.ok(held.left.slice(4000,5500).some(x=>Math.abs(x)>.01));},
  resample(){const a=renderScore({...asset,notes:[{at:0,length:400,key:57,velocity:70}]});const b=renderScore({...asset,notes:[{at:0,length:400,key:69,velocity:70}]});assert.notDeepEqual(a.left.slice(1000,2000),b.left.slice(1000,2000));},
  release(){const note={at:0,length:110,key:57,velocity:70};const held=renderScore({...asset,notes:[note]});assert.ok(held.left.slice(1760).some(n=>Math.abs(n)>.02));assert.ok(Math.abs(held.left.at(-1))<.001);},
  eviction(){assert.ok(renderScore({...asset,maximum:1}).trace.some(row=>row.reason==='复音淘汰'));assert.ok(renderScore({...asset,maximum:12}).trace.every(row=>row.reason==='自然结束'));},
  panorama(){const high=renderScore({...asset,notes:[{at:0,length:200,key:60,velocity:110}]});assert.ok(high.metrics.rightPeak>high.metrics.leftPeak);},
  waveform(){const w=encodeWave(out);assert.equal(new TextDecoder().decode(w.slice(0,4)),'RIFF');assert.equal(new DataView(w.buffer).getUint32(40,true),out.left.length*4);},
  trace(){assert.equal(report(out).voices.length,asset.notes.length);assert.equal(report(out).sampleRate,asset.rate);},
  'lead-in'(){
    const original=renderScore(leadAsset(3/8));
    assert.equal(leadRow(original,'甲').lead,2);assert.equal(leadRow(original,'乙').lead,0);
    assert.equal(original.left[14],3/16);assert.equal(original.left[15],9/16);
    const both=renderScore(leadAsset(-3/8));
    assert.equal(leadRow(both,'甲').lead,2);assert.equal(leadRow(both,'乙').lead,2);
    assert.equal(both.left[14],9/16);assert.equal(both.left[15],3/16);
    const solo=renderScore(leadAsset(-3/8,[{at:0,length:10,key:50,velocity:127},{at:2,length:10,key:61,velocity:127}]));
    assert.equal(leadRow(solo,'乙').lead,0);assert.equal(solo.left[14],9/16);
    const tied=renderScore({...leadAsset(3/8),samples:[leadAsset(3/8).samples[0],
      {id:'甲',root:60,rate:8000,strike:2,lead:0,pcm:pcm16([3/16,-1/16,0,0])},
      {id:'乙',root:61,rate:8000,strike:2,lead:0,pcm:pcm16([3/16,-1/16,0,0])}]});
    assert.equal(leadRow(tied,'甲').lead,2);assert.equal(leadRow(tied,'乙').lead,0);
    assert.equal(tied.left[14],3/4);
  },
  alignment(){
    const result=renderScore({version:1,rate:8000,maximum:4,ceiling:3/4,
      samples:[
        {id:'拨甲',root:60,rate:8000,strike:4,lead:0,pcm:pcm16([3/32,1/32,5/32,2/32,7/32,1/32,0,0,0,0,0,0])},
        {id:'拨乙',root:60,rate:8000,strike:6,lead:2,pcm:pcm16([25/32,27/32,1/32,2/32,3/32,1/32,4/32,2/32,0,0,0,0])}],
      regions:[struckRegion('拨甲',60),struckRegion('拨乙',72)],
      notes:[{at:4,length:10,key:60,velocity:127},{at:4,length:10,key:72,velocity:127}]});
    const first=leadRow(result,'拨甲'), second=leadRow(result,'拨乙');
    assert.equal(first.onset,28);assert.equal(second.onset,30);
    assert.equal(first.lead,4);assert.equal(second.lead,4);
    assert.equal(result.left[27],0);
    assert.equal(result.left[28],3/32);assert.equal(result.left[29],1/32);
    assert.equal(result.left[30],6/32);assert.equal(result.left[31],5/32);
    assert.equal(result.left[32],11/32);assert.equal(result.left[33],1/32);
    assert.ok(![...result.left].some(value=>value===25/32||value===27/32));
  },
  overlimit(){
    const heavy=(peak)=>({version:1,rate:8000,maximum:2,ceiling:3/4,
      samples:[{id:'重锤',root:60,rate:8000,pcm:pcm16([1/16,1/16,peak,1/16])}],
      regions:[struckRegion('重锤',60)],
      notes:[{at:0,length:10,key:60,velocity:127}]});
    const delivered=renderScore(heavy(12/16));
    assert.equal(delivered.left[2],12/16);
    assert.throws(()=>renderScore(heavy(13/16)),/第 2 帧.*无法合规/);
    assert.equal(delivered.left[2],12/16);
  }
};

const selected=process.argv[2];
if(selected&&!Object.hasOwn(checks,selected))throw new Error(`未知检查 ${selected}`);
for(const [name,check] of Object.entries(checks)){
  if(!selected||name===selected){check();console.log(`OK ${name}`);}
}
