import assert from 'node:assert/strict';

import {demo} from '../domain/demo.js';
import {renderScore} from '../domain/compile.js';
import {encodeWave} from '../domain/wave.js';
import {report} from '../domain/trace-report.js';
import {loadSamples} from '../domain/samples.js';
import {regions} from '../domain/regions.js';
import {solveCrossfade} from '../domain/crossfade.js';
const asset=demo(), out=renderScore(asset);
const layered=(overrides={})=>({
  version:1,rate:8000,maximum:2,
  samples:[
    {id:'低弦',root:60,rate:8000,pcm:Array(240).fill(32767)},
    {id:'高弦',root:60,rate:8000,pcm:Array(480).fill(13008)}
  ],
  regions:[
    {sample:'低弦',low:0,high:127,soft:1,hard:127,gain:1.27,pan:-1,attack:0,decay:0,sustain:1,release:0},
    {sample:'高弦',low:0,high:127,soft:1,hard:127,gain:1,pan:1,attack:0,decay:0,sustain:1,release:0}
  ],
  crossfade:{low:'低弦',high:'高弦',soft:10,hard:31,step:6,range:[-32768,3277],key:60,length:100},
  notes:[],
  ...overrides
});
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
  crossfade(){
    const score=layered();
    const solved=solveCrossfade(score.crossfade,regions(score.regions,loadSamples(score.samples)),score.rate);
    const {soft,hard,step,feasible,table}=solved;
    const count=hard-soft+1;
    const perStep=feasible.map((weights,index)=>weights.reduce((best,weight)=>Math.abs(weight-100*(index+1)/(count+1))<Math.abs(best-100*(index+1)/(count+1))?weight:best));
    assert.ok(perStep.some((weight,index)=>index&&Math.abs(weight-perStep[index-1])>step),'逐档最佳权重应违反步幅');
    assert.equal(table.length,count,'整表可解');
    table.forEach((weight,index)=>{
      assert.ok(feasible[index].includes(weight),'权重须在试音可行档内');
      if (index) assert.ok(weight>=table[index-1] && weight-table[index-1]<=step,'权重不减且增量不超步幅');
    });
    assert.ok(table[0]<=step && 100-table[count-1]<=step,'两端增量不超步幅');
    assert.deepEqual(table,[6,12,18,24,29,34,38,42,45,48,50,53,57,61,65,70,74,78,83,87,91,96]);
    const played=renderScore(layered({notes:[
      {at:0,length:100,key:60,velocity:9},
      {at:200,length:100,key:60,velocity:32},
      {at:400,length:100,key:60,velocity:20}
    ]}));
    assert.equal(played.trace[0].sample,'低弦','端点低侧单响');
    assert.equal(played.trace[1].sample,'高弦','端点高侧单响');
    assert.deepEqual(played.trace[2].sample,['低弦','高弦'],'交叠区双读头');
    assert.deepEqual(report(played).crossfade.weights,table,'试听与 WAV 共用签表');
    const again=renderScore(layered({notes:[{at:0,length:100,key:60,velocity:20}]}));
    assert.deepEqual(encodeWave(again),encodeWave(renderScore(layered({notes:[{at:0,length:100,key:60,velocity:20}]}))),'同签表渲染一致');
    const legacy=demo();
    delete legacy.crossfade;
    assert.equal(renderScore(legacy).crossfade,null,'无交叠的旧谱照常');
  },
  capacity(){
    const steal=renderScore(layered({notes:[
      {at:0,length:1000,key:60,velocity:20},
      {at:20,length:200,key:60,velocity:2}
    ]}));
    assert.deepEqual(steal.trace[0].sample,['低弦','高弦']);
    assert.equal(steal.trace[0].reason,'复音淘汰','短层结束前单层键须整击抢位');
    assert.equal(steal.trace[0].exit,160);
    assert.equal(steal.trace[1].sample,'低弦');
    assert.equal(steal.trace[1].start,160);
    assert.ok(steal.right.slice(160,480).every(x=>x===0),'抢位后双层键短层让位');
    const direct=renderScore(layered({notes:[
      {at:0,length:1000,key:60,velocity:20},
      {at:30,length:200,key:60,velocity:2}
    ]}));
    assert.ok(direct.trace.every(row=>row.reason!=='复音淘汰'),'恰在短层结束时不抢位');
    assert.equal(direct.trace[0].reason,'自然结束');
    assert.equal(direct.trace[0].exit,480,'长层自然结束');
    assert.equal(direct.trace[1].start,240,'单层键直接入位');
    assert.ok(direct.right.slice(240,480).some(x=>x!==0),'长层仍在响');
  },
  reject(){
    const notes=[{at:0,length:500,key:60,velocity:2},{at:100,length:200,key:60,velocity:20}];
    const rejected=renderScore(layered({maximum:1,notes}));
    assert.equal(rejected.trace[1].reason,'容量不足','容量为一拒绝双层键');
    assert.equal(rejected.trace[1].start,800);
    assert.equal(rejected.trace[1].exit,800);
    assert.equal(rejected.trace[0].reason,'自然结束');
    assert.equal(rejected.trace[0].exit,240);
    const clean=renderScore(layered({maximum:1,notes:[notes[0]]}));
    assert.deepEqual(rejected.left,clean.left,'旧键仍在响');
    assert.deepEqual(rejected.right,clean.right);
    assert.deepEqual(encodeWave(rejected),encodeWave(clean),'试听与 WAV 一致');
    assert.deepEqual(rejected.trace[0],clean.trace[0],'退出记录一致');
  },
  unsolvable(){
    const good=renderScore(layered({notes:[{at:0,length:100,key:60,velocity:20}]}));
    assert.throws(()=>renderScore(layered({crossfade:{...layered().crossfade,soft:40,hard:44,step:80}})),/交叠表在力度 42 无法延续/,'报最早不能延续的档');
    assert.throws(()=>renderScore(layered({crossfade:{...layered().crossfade,soft:10,hard:20,step:6}})),/交叠表在力度 21 无法延续/,'端点增量不足报终点外一档');
    const again=renderScore(layered({notes:[{at:0,length:100,key:60,velocity:20}]}));
    assert.deepEqual(again.left,good.left,'保留旧设');
    assert.deepEqual(report(again).crossfade,report(good).crossfade);
  }
};

const selected=process.argv[2];
if(selected&&!Object.hasOwn(checks,selected))throw new Error(`未知检查 ${selected}`);
for(const [name,check] of Object.entries(checks)){
  if(!selected||name===selected){check();console.log(`OK ${name}`);}
}
