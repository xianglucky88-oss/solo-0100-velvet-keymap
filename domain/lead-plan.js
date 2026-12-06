import {panGains} from './pan.js';
import {phaseIncrement} from './pitch.js';
import {takeSample} from './resample.js';

// 每击的前导候选：录音师给的前导切入点 lead 与源撞击点 strike 之间的一段。
// 从撞击帧向回用同一连续移调读头分位：position(f)=strike+(f-撞击帧)*increment，
// 撞击帧上读头恰好落在源撞击点；片头（输出第 0 帧）之前的部分裁掉。
export function leadCandidate(note, region, rate) {
  const source=region.sample;
  const increment=phaseIncrement(note,source,rate);
  let drop=Math.floor((source.strike-source.lead)/increment+1e-9);
  while (drop>0 && source.strike-drop*increment<source.lead-1e-9) drop-=1;
  const onset=note.start-drop;
  const start=Math.max(0,onset), end=note.start;
  const gains=panGains(region.pan);
  const strength=region.gain*note.velocity/127;
  const left=new Float32Array(end-start), right=new Float32Array(end-start);
  for (let frame=start;frame<end;frame+=1) {
    const value=takeSample(source,source.strike+(frame-note.start)*increment)*strength;
    left[frame-start]=value*gains[0]; right[frame-start]=value*gains[1];
  }
  return {noteId:note.id,onset,start,end,left,right,weight:source.strike-source.lead};
}

// 在一组互相交叠的候选上分支定界：守住 [lo,hi) 内逐帧逐声道的叠音绝对值上限，
// 最大化保留的前导样帧数。候选按谱序传入，先探保留分支且仅在严格更优时更新，
// 同分时自然落在谱序更早保留的解。无可行子集时返回 null。
function solveComponent(cands, baseLeft, baseRight, ceiling, limit) {
  const lo=Math.min(...cands.map(c=>c.start));
  let hi=0;
  for (const c of cands) hi=Math.max(hi,Math.min(c.end,limit));
  const n=cands.length;
  const sumLeft=new Float32Array(hi-lo), sumRight=new Float32Array(hi-lo);
  const suffixWeight=new Array(n+1).fill(0), suffixMinStart=new Array(n+1).fill(hi);
  for (let i=n-1;i>=0;i-=1) {
    suffixWeight[i]=suffixWeight[i+1]+cands[i].weight;
    suffixMinStart[i]=Math.min(cands[i].start,suffixMinStart[i+1]);
  }
  const kept=new Array(n).fill(false);
  let best=-1, bestKept=null;
  const violates=(from,to)=>{
    for (let frame=from;frame<to;frame+=1) {
      if (Math.abs(baseLeft[frame]+sumLeft[frame-lo])>ceiling) return true;
      if (Math.abs(baseRight[frame]+sumRight[frame-lo])>ceiling) return true;
    }
    return false;
  };
  const dfs=(i,from,weight)=>{
    const frontier=Math.min(suffixMinStart[i],hi);
    if (violates(from,frontier)) return;
    if (i===n) {
      if (weight>best) { best=weight; bestKept=kept.slice(); }
      return;
    }
    if (weight+suffixWeight[i]<=best) return;
    const c=cands[i], stop=Math.min(c.end,limit);
    kept[i]=true;
    for (let frame=c.start;frame<stop;frame+=1) { sumLeft[frame-lo]+=c.left[frame-c.start]; sumRight[frame-lo]+=c.right[frame-c.start]; }
    dfs(i+1,frontier,weight+c.weight);
    for (let frame=c.start;frame<stop;frame+=1) { sumLeft[frame-lo]-=c.left[frame-c.start]; sumRight[frame-lo]-=c.right[frame-c.start]; }
    kept[i]=false;
    dfs(i+1,frontier,weight);
  };
  dfs(0,lo,0);
  return bestKept && {weight:best,kept:bestKept};
}

// 全句求解：候选按谱序排列。帧区间不相交的候选互不影响，分组独立求解后合并。
// 候选覆盖不到的帧只有主音，直接按基线校验。全部可行返回 {kept}；
// 无解时二分最早不能合规的前缀末帧，返回 {infeasible:帧号}。
export function planLeadIns(baseLeft, baseRight, candidates, ceiling) {
  const length=baseLeft.length;
  const solve=(limit)=>{
    const kept=new Array(candidates.length).fill(false);
    const pool=[];
    let total=0;
    candidates.forEach((candidate,order)=>{
      if (candidate.start>=candidate.end) {
        if (candidate.start<limit) { kept[order]=true; total+=candidate.weight; }
        return;
      }
      if (candidate.start<limit) pool.push({candidate,order});
    });
    pool.sort((a,b)=>a.candidate.start-b.candidate.start||a.order-b.order);
    const components=[];
    for (const item of pool) {
      const end=Math.min(item.candidate.end,limit);
      const last=components[components.length-1];
      if (last && item.candidate.start<last.hi) {
        last.items.push(item); last.hi=Math.max(last.hi,end);
      } else components.push({lo:item.candidate.start,hi:end,items:[item]});
    }
    let cursor=0;
    const baseViolates=(frame)=>Math.abs(baseLeft[frame])>ceiling||Math.abs(baseRight[frame])>ceiling;
    for (const component of components) {
      for (let frame=cursor;frame<Math.min(component.lo,limit);frame+=1) if (baseViolates(frame)) return null;
      cursor=Math.max(cursor,component.hi);
    }
    for (let frame=cursor;frame<limit;frame+=1) if (baseViolates(frame)) return null;
    for (const component of components) {
      component.items.sort((a,b)=>a.order-b.order);
      const solved=solveComponent(component.items.map(item=>item.candidate),baseLeft,baseRight,ceiling,limit);
      if (!solved) return null;
      total+=solved.weight;
      component.items.forEach((item,index)=>{ if (solved.kept[index]) kept[item.order]=true; });
    }
    return {weight:total,kept};
  };
  const full=solve(length);
  if (full) return {kept:full.kept};
  let lo=0, hi=length;
  while (hi-lo>1) {
    const mid=(lo+hi)>>1;
    if (solve(mid)) lo=mid; else hi=mid;
  }
  return {infeasible:lo};
}
