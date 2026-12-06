// 在动作帧允许的踏板百分档上回溯，找实际换档次数最少的踏板轨。
// 同分（换档次数相同）取最早差异处深度较浅者。无解时报告首个见证无法重演的帧。
import {step,initialState,eq,frac,cmp,toNumber,ZERO,ONE,voiceStateLabel,gainAt} from './pedal-model.js';

export function solvePedal({maximum, frames}){
  const atFrame=new Map();
  for (const spec of frames){
    if (!atFrame.has(spec.frame)) atFrame.set(spec.frame,{...spec,depthChoices:spec.depthChoices?[...spec.depthChoices]:[spec.depth]});
  }
  const actionFrames=[...atFrame.keys()].sort((a,b)=>a-b);
  let best=null;            // {shifts, depths, state}
  let firstFailure=null;    // 首个使整帧见证无法重演的帧

  // 同一失败帧上，按导致该状态的整条踏板路径（各动作帧深度）保留每个分支：
  // 每个分支记录失败的见证，以及该路径下相关键击的可能状态。
  function rememberFailure(frame, failures, state){
    if (firstFailure && frame!==firstFailure.frame) return;
    const path=state.snapshots.filter((row)=>atFrame.has(row.frame))
      .map((row)=>({frame:row.frame,深度:toNumber(row.depth)}));
    const pathKey=path.map((row)=>`${row.frame}:${row.深度}`).join('>');
    const branch={
      踏板路径:path,
      失败见证:failures.map((f)=>({键击:f.id,要求:toNumber(f.wanted),实际:toNumber(f.actual),状态:f.state})),
      键击状态:[
        ...state.voices.map((v)=>({键击:v.id,状态:voiceStateLabel(v,state.frame),增益:toNumber(gainAt(v,state.frame))})),
        ...[...state.graveyard.entries()].map(([id,g])=>({键击:id,状态:g.reason,增益:toNumber(g.gain)}))
      ]
    };
    if (!firstFailure) firstFailure={frame,branches:new Map()};
    if (!firstFailure.branches.has(pathKey)) firstFailure.branches.set(pathKey,branch);
  }

  function visit(index, state){
    if (best && state.shifts>best.shifts) return; // 换档数已不可能更优
    if (index===actionFrames.length) finish(state);
    else {
      const spec=atFrame.get(actionFrames[index]);
      // 浅档优先：同分时最早差异处自然取到较浅者。
      const choices=[...spec.depthChoices].sort(cmp);
      for (const depth of choices){
        const next=advanceTo(state,spec.frame,{
          depth, releases:spec.releases, strikes:spec.strikes, witnesses:spec.witnesses
        });
        if (next.kind==='fail'){ rememberFailure(spec.frame,next.failures,next.state); continue; }
        visit(index+1,next.state);
      }
    }
  }

  // 非动作帧沿用深度、无谱列事件，仅推进自然释音；目标帧才带动作事件。
  // 初始为虚拟帧 -1，故到帧 0 恰好走一步。
  function advanceTo(state, targetFrame, events){
    let current=state;
    const steps=targetFrame-current.frame;
    for (let k=1;k<=steps;k+=1){
      const out=step(current,k===steps?events:undefined);
      current=out.state;
      if (k===steps && out.witnessFailures.length)
        return {kind:'fail',failures:out.witnessFailures,state:current};
    }
    return {kind:'ok',state:current};
  }

  function finish(state){
    if (!best || state.shifts<best.shifts ||
        (state.shifts===best.shifts && shallowerEarlier(state,best.state))){
      best={shifts:state.shifts,depths:trackDepths(state),state};
    }
  }
  function trackDepths(state){
    return state.snapshots.filter((row)=>atFrame.has(row.frame)).map((row)=>({frame:row.frame,depth:row.depth}));
  }
  // 同分比较：最早出现深度差异的动作帧上，深度较浅者胜。
  function shallowerEarlier(a,b){
    const ta=trackDepths(a), tb=trackDepths(b);
    for (let i=0;i<Math.min(ta.length,tb.length);i+=1){
      if (!eq(ta[i].depth,tb[i].depth)) return cmp(ta[i].depth,tb[i].depth)<0;
    }
    return false;
  }

  visit(0,initialState(maximum));
  if (!best){
    return {solvable:false, failure:summarizeFailure(firstFailure,atFrame)};
  }
  return {solvable:true, shifts:best.shifts, pedal:best.depths, state:best.state};
}

function summarizeFailure(failure, atFrame){
  if (!failure) return null;
  void atFrame;
  const branches=[...failure.branches.values()];
  // 汇总“各自可达却不能共存”的见证：每条踏板路径单独满足的见证，合到同一帧即冲突。
  const coexist=[];
  const possibleStates=new Map();
  for (const branch of branches){
    const path=branch.踏板路径.map((row)=>`${row.frame}ms=${row.深度}`).join('，');
    for (const f of branch.失败见证){
      coexist.push(`路径 [${path}]：键击 ${f.键击} 要求见证 ${f.要求}，实际为 ${f.实际}（${f.状态}）`);
    }
    for (const row of branch.键击状态){
      const key=row.键击;
      if (!possibleStates.has(key)) possibleStates.set(key,new Set());
      possibleStates.get(key).add(`${row.状态}(增益 ${row.增益})`);
    }
  }
  return {
    帧:failure.frame,
    说明:`第 ${failure.frame} 帧的整帧见证无法重演：各踏板路径下的见证各自可达却不能共存`,
    档位分支:branches.map((b)=>({
      踏板路径:b.踏板路径,
      失败见证:b.失败见证,
      键击状态:b.键击状态
    })),
    不能共存的见证:coexist,
    相关键击可能状态:[...possibleStates.entries()].map(([键击,states])=>({键击,可能状态:[...states]}))
  };
}

// 给定一条已解出的踏板轨做确定性重演（供试听/WAV 共用的原演奏入口使用）。
export function replay({maximum, frames}, pedal){
  const depthAt=new Map(pedal.map((row)=>[row.frame,row.depth]));
  const specs=new Map(frames.map((f)=>[f.frame,f]));
  let state=initialState(maximum);
  const lastAction=Math.max(...frames.map((f)=>f.frame));
  while (state.frame<lastAction){
    const target=state.frame+1;
    const spec=specs.get(target);
    const events=spec?{
      depth:depthAt.get(target)??spec.depth,
      releases:spec.releases, strikes:spec.strikes, witnesses:spec.witnesses
    }:undefined;
    const out=step(state,events);
    if (out.witnessFailures.length) throw new Error(`第 ${target} 帧重演失败`);
    state=out.state;
  }
  return state;
}

export {frac,ZERO,ONE,cmp,toNumber};
