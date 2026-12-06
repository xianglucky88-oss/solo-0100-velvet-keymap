import assert from 'node:assert/strict';

import {demo} from '../domain/demo.js';
import {renderScore} from '../domain/compile.js';
import {encodeWave} from '../domain/wave.js';
import {report} from '../domain/trace-report.js';
import {roundtripAcceptance} from './roundtrip-check.js';
const asset=demo(), out=renderScore(asset);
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
  roundtrip(){return roundtripAcceptance();}
};

const selected=process.argv[2];
if(selected&&!Object.hasOwn(checks,selected))throw new Error(`未知检查 ${selected}`);
const run=async()=>{
  for(const [name,check] of Object.entries(checks)){
    if(!selected||name===selected){await check();console.log(`OK ${name}`);}
  }
};
run().catch((error)=>{console.error(error);process.exit(1);});
