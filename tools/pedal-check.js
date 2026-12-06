// 踏板轨的有界样例断言：覆盖题目指定的全部可观察结果。
import assert from 'node:assert/strict';
import {solvePedal} from '../domain/pedal-solver.js';
import {buildScenario,buildSampleBank,RATE,MAXIMUM} from '../domain/pedal-scenario.js';
import {performPedal} from '../domain/pedal-audio.js';
import {encodeWave} from '../domain/wave.js';
import {step,initialState,gainAt,toNumber,frac,ZERO,ONE,releaseFrames} from '../domain/pedal-model.js';

// 释音帧数 = 原释音 / (1-深度)，向上取整；满踩不可释音。
function checkReleaseFrames(){
  assert.equal(releaseFrames(8,ZERO),8);
  assert.equal(releaseFrames(8,frac(1,2)),16);
  assert.equal(releaseFrames(4,frac(1,2)),8);
  assert.equal(releaseFrames(7,frac(1,3)),Math.ceil(7/(2/3)));
  assert.equal(releaseFrames(8,ONE),Infinity);
}

// 标准场景：12ms 可零或半踩且两键仍为 1；16ms 满踩接 C；最少换档 1 次。
function standardSolve(){
  const r=solvePedal(buildScenario());
  assert.equal(r.solvable,true);
  assert.equal(r.shifts,1,'实际换档次数应为 1（仅 16ms 抬到满踩）');
  const depths=Object.fromEntries(r.pedal.map((p)=>[p.frame,toNumber(p.depth)]));
  assert.equal(depths[12],0,'最优轨在 12ms 选零踩（同换档数下最早差异处较浅者）');
  assert.equal(depths[16],1);
  const at=(f)=>r.state.snapshots.find((s)=>s.frame===f);
  const f12=at(12);
  assert.equal(toNumber(gainAt(f12.voices.find((v)=>v.id==='B'),12)),1);
  assert.equal(toNumber(gainAt(f12.voices.find((v)=>v.id==='A'),12)),1);
  const f16=at(16);
  assert.equal(f16.voices.length,MAXIMUM,'两复音位');
  assert.equal(toNumber(gainAt(f16.voices.find((v)=>v.id==='B'),16)),0.5,'B 冻在半增益');
  assert.ok(f16.voices.some((v)=>v.id==='C'&&v.held),'C 在 16ms 接入并按住');
  assert.ok(!f16.voices.some((v)=>v.id==='A'),'零踩路径下 A 已自然退出');
}

// 半踩留 A 抢 B 的逐帧机理。
function halfPedalMechanics(){
  const sc=buildScenario();
  let s=initialState(MAXIMUM);
  const by=Object.fromEntries(sc.frames.map((f)=>[f.frame,f]));
  ({state:s}=step(s,{depth:ZERO,strikes:by[0].strikes}));
  ({state:s}=step(s,{depth:ZERO,strikes:by[1].strikes}));
  for(let f=2;f<12;f+=1)({state:s}=step(s,undefined));
  ({state:s}=step(s,{depth:frac(1,2),releases:by[12].releases}));
  assert.equal(s.voices.find((v)=>v.id==='B').relLen,16,'B 释音 8ms 在半踩下拉长到 16 帧');
  assert.equal(s.voices.find((v)=>v.id==='A').relLen,8,'A 释音 4ms 在半踩下拉长到 8 帧');
  for(let f=13;f<=15;f+=1)({state:s}=step(s,undefined));
  ({state:s}=step(s,{depth:ONE,strikes:by[16].strikes}));
  assert.ok(s.graveyard.get('B'),'半踩时满踩冻结后两离键声部同类，按起音时间最早的 B 被抢');
  assert.equal(s.graveyard.get('B').reason,'抢位');
  assert.ok(s.voices.some((v)=>v.id==='A'),'A 被满踩留住');
  assert.ok(s.voices.some((v)=>v.id==='C'));
}

// 冲突场景：B 见证改为 0，两条路径各自可达却不能共存；报告首个失败帧 16。
function conflict(){
  const r=solvePedal(buildScenario({conflict:true}));
  assert.equal(r.solvable,false);
  assert.equal(r.failure.帧,16);
  assert.equal(r.failure.档位分支.length,2,'零踩与半踩两条路径都在 16ms 失败');
  const zero=r.failure.档位分支.find((b)=>b.踏板路径.some((p)=>p.frame===12&&p.深度===0));
  const half=r.failure.档位分支.find((b)=>b.踏板路径.some((p)=>p.frame===12&&p.深度===0.5));
  assert.ok(zero&&half);
  assert.ok(zero.键击状态.some((v)=>v.键击==='A'&&v.状态==='自然结束'),'零踩路径 A 自然退出');
  assert.ok(half.键击状态.some((v)=>v.键击==='B'&&v.状态==='抢位'),'半踩路径 B 被抢');
  assert.ok(half.键击状态.some((v)=>v.键击==='A'&&v.状态==='离键被保持'),'半踩路径留住 A');
}

// 试听与 WAV 共用 performPedal；收尾帧抬踏并播完尾音。
function audio(){
  const r=solvePedal(buildScenario());
  const out=performPedal(buildScenario(),r.pedal,buildSampleBank());
  assert.equal(out.rate,RATE);
  // 32ms 抬踏后 B/C 各自走 8 帧释音，到 40ms 归零；尾部非零且最后回落到接近零。
  assert.ok(out.left.length>=40*RATE/1000,'至少播到尾音结束的 40ms');
  assert.ok(Math.abs(out.left[39*8])>0.01,'39ms 仍有尾音');
  // 释音段峰值随帧显著回落，末段（39ms）幅度远小于抬踏帧（32ms）。
  const peak=(ms)=>{let m=0;for(let k=0;k<8;k+=1)m=Math.max(m,Math.abs(out.left[ms*8+k]));return m;};
  assert.ok(peak(39)<peak(32)*0.2,'尾音包络线性回落至抬踏帧的两成以下');
  assert.ok(Math.abs(out.left.at(-1))<0.05,'末帧振幅已很小');
  const bytes=encodeWave(out);
  assert.equal(new TextDecoder().decode(bytes.slice(0,4)),'RIFF');
  assert.equal(new DataView(bytes.buffer).getUint32(40,true),out.left.length*4);
  assert.equal(out.metrics.clipped,0,'无过载');
}

// 抢位优先级：释音中、离键被保持都优先于仍按住者被抢。
function preemptionPriority(){
  const strike=(id,key,order)=>({id,key,release:40,order});
  // 释音中 X + 按住 Z，接新键 W：先抢释音中的 X。
  let s=initialState(MAXIMUM);
  ({state:s}=step(s,{depth:ZERO,strikes:[strike('X',60,0)]}));
  ({state:s}=step(s,{depth:ZERO,strikes:[strike('Z',64,1)]}));
  ({state:s}=step(s,{depth:ZERO,releases:['X']}));
  ({state:s}=step(s,{depth:ZERO,strikes:[strike('W',67,2)]}));
  assert.deepEqual([...s.graveyard.keys()],['X']);
  assert.ok(s.voices.some((v)=>v.id==='Z')&&s.voices.some((v)=>v.id==='W'));
  // 满踩保持 X + 按住 Z，接新键 W：先抢离键被保持的 X。
  let t=initialState(MAXIMUM);
  ({state:t}=step(t,{depth:ZERO,strikes:[strike('X',60,0)]}));
  ({state:t}=step(t,{depth:ZERO,strikes:[strike('Z',64,1)]}));
  ({state:t}=step(t,{depth:ONE,releases:['X']}));
  ({state:t}=step(t,{depth:ONE,strikes:[strike('W',67,2)]}));
  assert.deepEqual([...t.graveyard.keys()],['X']);
  assert.ok(t.voices.some((v)=>v.id==='Z')&&t.voices.some((v)=>v.id==='W'));
}

const checks={releaseFrames:checkReleaseFrames,standardSolve,halfPedalMechanics,conflict,audio,preemptionPriority};
const selected=process.argv[2];
if (selected&&!Object.hasOwn(checks,selected)) throw new Error(`未知检查 ${selected}`);
for (const [name,check] of Object.entries(checks)){
  if (!selected||name===selected){ await check(); console.log(`OK pedal/${name}`); }
}
