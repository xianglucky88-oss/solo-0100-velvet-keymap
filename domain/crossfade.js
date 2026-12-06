import {integer, requireValue, text} from '../core/validation.js';
import {makeHead, readHead} from './voice.js';

function renderLayer(region, key, length, rate) {
  const note={id:0,start:0,end:Math.round(length*rate/1000),key,velocity:127};
  const head=makeHead(note,region,rate,100);
  const source=region.sample;
  const total=source.loop ? head.deadline : Math.min(head.deadline,Math.ceil(source.pcm.length/head.increment));
  const left=new Float32Array(total), right=new Float32Array(total);
  for (let frame=0;frame<total;frame+=1) {
    const sample=readHead(head,frame);
    left[frame]=sample*head.gains[0];
    right[frame]=sample*head.gains[1];
  }
  return {left,right};
}

function signedValue(sample) {
  return Math.round(sample*(sample<0?32768:32767));
}

export function feasibleWeights(low, high, velocity, floor, ceil) {
  const frames=Math.max(low.left.length,high.left.length);
  const scale=velocity/127;
  const upper=ceil>=0 ? (ceil+0.5)/32767 : (ceil+0.5)/32768;
  const lower=floor>0 ? (floor-0.5)/32767 : (floor-0.5)/32768;
  const layers=[[low.left,high.left],[low.right,high.right]];
  let lo=0, hi=100;
  for (let frame=0;frame<frames && lo<=hi;frame+=1) {
    for (const [lowChannel,highChannel] of layers) {
      const alpha=scale*(lowChannel[frame]||0);
      const beta=scale*((highChannel[frame]||0)-(lowChannel[frame]||0))/100;
      if (beta===0) {
        if (alpha<lower || alpha>upper) { lo=1; hi=0; }
        continue;
      }
      let first=(lower-alpha)/beta, last=(upper-alpha)/beta;
      if (first>last) [first,last]=[last,first];
      lo=Math.max(lo,first);
      hi=Math.min(hi,last);
    }
  }
  if (lo>hi) return [];
  const inRange=(weight)=>{
    for (let frame=0;frame<frames;frame+=1) {
      for (const [lowChannel,highChannel] of layers) {
        const mixed=scale*((lowChannel[frame]||0)+(weight/100)*((highChannel[frame]||0)-(lowChannel[frame]||0)));
        const value=signedValue(mixed);
        if (value<floor || value>ceil) return false;
      }
    }
    return true;
  };
  let first=-1;
  for (let weight=Math.max(0,Math.floor(lo)-1);weight<=Math.min(100,Math.ceil(hi)+1);weight+=1) {
    if (inRange(weight)) { first=weight; break; }
  }
  if (first<0) return [];
  let last=first;
  for (let weight=Math.min(100,Math.ceil(hi)+1);weight>first;weight-=1) {
    if (inRange(weight)) { last=weight; break; }
  }
  const weights=[];
  for (let weight=first;weight<=last;weight+=1) weights.push(weight);
  return weights;
}

export function solveTable(feasible, soft, hard, step) {
  const count=hard-soft+1;
  const span=count+1;
  const deviation=(index,weight)=>Math.abs(weight*span-100*(index+1));
  const reach=[];
  for (let index=0;index<count;index+=1) {
    const row=new Uint8Array(101);
    for (const weight of feasible[index]) {
      if (index===0) row[weight]=weight<=step?1:0;
      else {
        for (let prior=Math.max(0,weight-step);prior<=weight;prior+=1) {
          if (reach[index-1][prior]) { row[weight]=1; break; }
        }
      }
    }
    if (!row.some(Boolean)) throw new Error(`交叠表在力度 ${soft+index} 无法延续`);
    reach.push(row);
  }
  const terminal=(weight)=>100-weight<=step;
  if (!feasible[count-1].some((weight)=>reach[count-1][weight] && terminal(weight))) {
    throw new Error(`交叠表在力度 ${hard+1} 无法延续`);
  }
  const peak=[];
  for (let index=0;index<count;index+=1) {
    const row=new Array(101).fill(Infinity);
    for (const weight of feasible[index]) {
      if (!reach[index][weight]) continue;
      const own=deviation(index,weight);
      if (index===0) row[weight]=own;
      else {
        let best=Infinity;
        for (let prior=Math.max(0,weight-step);prior<=weight;prior+=1) best=Math.min(best,peak[index-1][prior]);
        row[weight]=Math.max(own,best);
      }
    }
    peak.push(row);
  }
  let maxDeviation=Infinity;
  for (const weight of feasible[count-1]) if (reach[count-1][weight] && terminal(weight)) maxDeviation=Math.min(maxDeviation,peak[count-1][weight]);
  const total=[];
  for (let index=0;index<count;index+=1) {
    const row=new Array(101).fill(Infinity);
    for (const weight of feasible[index]) {
      if (!reach[index][weight]) continue;
      const own=deviation(index,weight);
      if (own>maxDeviation) continue;
      if (index===0) row[weight]=own;
      else {
        let best=Infinity;
        for (let prior=Math.max(0,weight-step);prior<=weight;prior+=1) best=Math.min(best,total[index-1][prior]);
        if (best<Infinity) row[weight]=own+best;
      }
    }
    total.push(row);
  }
  let sumDeviation=Infinity;
  for (const weight of feasible[count-1]) if (reach[count-1][weight] && terminal(weight)) sumDeviation=Math.min(sumDeviation,total[count-1][weight]);
  const complete=new Array(count);
  complete[count-1]=new Array(101).fill(Infinity);
  for (const weight of feasible[count-1]) {
    if (reach[count-1][weight] && terminal(weight) && deviation(count-1,weight)<=maxDeviation) complete[count-1][weight]=deviation(count-1,weight);
  }
  for (let index=count-2;index>=0;index-=1) {
    complete[index]=new Array(101).fill(Infinity);
    for (const weight of feasible[index]) {
      if (!reach[index][weight]) continue;
      const own=deviation(index,weight);
      if (own>maxDeviation) continue;
      let best=Infinity;
      for (let next=weight;next<=Math.min(100,weight+step);next+=1) best=Math.min(best,complete[index+1][next]);
      if (best<Infinity) complete[index][weight]=own+best;
    }
  }
  const table=[];
  let remaining=sumDeviation, previous=0;
  for (let index=0;index<count;index+=1) {
    for (const weight of feasible[index]) {
      if (weight<previous || weight-previous>step) continue;
      if (index===count-1 && !terminal(weight)) continue;
      const own=deviation(index,weight);
      if (own>maxDeviation || complete[index][weight]!==remaining) continue;
      table.push(weight);
      remaining-=own;
      previous=weight;
      break;
    }
  }
  return table;
}

export function crossfadeAudition(input, regionList, rate) {
  requireValue(input && typeof input==='object' && !Array.isArray(input),'交叠设置须为对象');
  const lowId=text(input.low,'交叠低层样本');
  const highId=text(input.high,'交叠高层样本');
  requireValue(lowId!==highId,'交叠两层须为不同样本');
  const lowRegion=regionList.find((region)=>region.sample.id===lowId);
  const highRegion=regionList.find((region)=>region.sample.id===highId);
  requireValue(lowRegion && highRegion,'交叠引用的样本须已配置键区');
  const soft=integer(input.soft,1,127,'交叠起点力度');
  const hard=integer(input.hard,soft,127,'交叠终点力度');
  const step=integer(input.step,1,100,'交叠步幅');
  const range=input.range ?? [-32768,32767];
  requireValue(Array.isArray(range) && range.length===2,'交叠样值范围须为上下限');
  const floor=integer(range[0],-32768,32767,'交叠样值下限');
  const ceil=integer(range[1],floor,32767,'交叠样值上限');
  const key=integer(input.key ?? 60,0,127,'试音键位');
  const length=integer(input.length ?? 400,10,1000,'试音时长');
  const lowRender=renderLayer(lowRegion,key,length,rate);
  const highRender=renderLayer(highRegion,key,length,rate);
  const feasible=[];
  for (let velocity=soft;velocity<=hard;velocity+=1) feasible.push(feasibleWeights(lowRender,highRender,velocity,floor,ceil));
  return {lowRegion,highRegion,soft,hard,step,range:[floor,ceil],key,length,feasible};
}

export function solveCrossfade(input, regionList, rate) {
  const audition=crossfadeAudition(input,regionList,rate);
  return {...audition,table:solveTable(audition.feasible,audition.soft,audition.hard,audition.step)};
}
