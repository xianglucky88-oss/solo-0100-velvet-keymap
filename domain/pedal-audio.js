// 踏板试奏的统一演奏入口：试听与 WAV 共用本模块。
// 8000 Hz、毫秒帧（每帧 8 个采样），两复音位；长样本靠循环区间续播。
import {step,initialState,gainAt,toNumber,ZERO,voiceStateLabel} from './pedal-model.js';
import {takeSample} from './resample.js';
import {wrap} from './sample-loop.js';
import {panGains} from './pan.js';
import {meter} from './peak.js';

const clone=(state)=>({
  ...state,
  depth:{...state.depth},
  voices:state.voices.map((v)=>({...v,g0:{...v.g0},depth:{...v.depth}})),
  graveyard:new Map(state.graveyard),
  snapshots:[]
});

// 返回收尾帧起的每一帧状态：抬踏（深度归零）、仍按住的键离键，随后播完尾音。
export function tailChain(solvedState, scenario){
  let state=clone(solvedState);
  const releases=state.voices.filter((v)=>v.held).map((v)=>v.id);
  const rows=[];
  ({state}=step(state,{depth:ZERO,releases,witnesses:{}}));
  rows.push(state);
  let guard=0;
  while (state.voices.length && guard<10000){
    ({state}=step(state,undefined));
    rows.push(state);
    guard+=1;
  }
  return rows;
}

// 统一演奏入口：给定踏板轨（动作帧深度）与样本库，产出立体声 Float PCM 与逐帧快照。
export function performPedal(scenario, pedal, bank){
  const {rate,maximum,frames}=scenario;
  const perMs=rate/1000;
  const specs=new Map(frames.map((f)=>[f.frame,f]));
  const depthAt=new Map(pedal.map((row)=>[row.frame,row.depth]));

  let state=initialState(maximum);
  const renderers=new Map();
  const ensureRenderer=(voice)=>{
    if (!renderers.has(voice.id)){
      const sample=bank.get(voice.key);
      renderers.set(voice.id,{sample,position:0,
        increment:sample.rate/rate*2**((voice.key-sample.root)/12),
        gains:panGains(0)});
    }
  };

  const length=(scenario.endFrame+200)*perMs;
  const left=new Float32Array(length), right=new Float32Array(length);
  const snapshots=[];
  const renderFrame=(frameState)=>{
    const base=frameState.frame*perMs;
    const row={frame:frameState.frame,depth:toNumber(frameState.depth),voices:[]};
    for (const voice of frameState.voices){
      ensureRenderer(voice);
      const r=renderers.get(voice.id);
      const env=toNumber(gainAt(voice,frameState.frame));
      row.voices.push({id:voice.id,key:voice.key,gain:env,state:voiceStateLabel(voice,frameState.frame)});
      for (let k=0;k<perMs;k+=1){
        const wave=takeSample(r.sample,r.position)*env;
        r.position=wrap(r.position+r.increment,r.sample.loop);
        const index=base+k;
        left[index]+=wave*r.gains[0];
        right[index]+=wave*r.gains[1];
      }
    }
    snapshots.push(row);
  };

  // 单条帧序列：动作帧取踏板轨深度，空闲帧沿用；收尾帧抬踏并播完尾音。
  // 初始为虚拟帧 -1，循环从帧 0（B 起音）逐帧推进到收尾前一帧。
  for (let targetFrame=0; targetFrame<scenario.endFrame; targetFrame+=1){
    const spec=specs.get(targetFrame);
    const events=spec?{
      depth:depthAt.get(targetFrame)??spec.depth,
      releases:spec.releases, strikes:spec.strikes, witnesses:spec.witnesses
    }:undefined;
    const out=step(state,events);
    if (out.witnessFailures.length) throw new Error(`第 ${targetFrame} 帧见证无法重演`);
    state=out.state;
    renderFrame(state);
  }
  for (const frameState of tailChain(state,scenario)) renderFrame(frameState);

  let used=length;
  while (used>0 && left[used-1]===0 && right[used-1]===0) used-=1;
  const trimmed={left:left.slice(0,used),right:right.slice(0,used)};
  return {...trimmed,rate,frames:snapshots,metrics:meter(trimmed.left,trimmed.right)};
}
