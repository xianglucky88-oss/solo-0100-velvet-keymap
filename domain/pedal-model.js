// 踏板轨求解的毫秒帧模型。
// 深度、增益全部用 {n,d} 精确分数表示，避免 0.5 之类浮点比较问题。
import {requireValue} from '../core/validation.js';

const gcd=(a,b)=>{while(b){[a,b]=[b,a%b];}return Math.abs(a);};
export function frac(n,d=1){
  if (d<0){n=-n;d=-d;}
  const g=gcd(n,d)||1;
  return {n:n/g,d:d/g};
}
export const isFrac=(v)=>v && Number.isInteger(v.n) && Number.isInteger(v.d) && v.d>0;
export const eq=(a,b)=>a.n*b.d===b.n*a.d;
export const cmp=(a,b)=>a.n*b.d-b.n*a.d;
export const mul=(a,b)=>frac(a.n*b.n,a.d*b.d);
export const toNumber=(v)=>v.n/v.d;
const ZERO={n:0,d:1}, ONE={n:1,d:1};
export {ZERO,ONE};

// 离键释音帧数 = 原释音帧数 / (1 - 深度)，向上取整。深度为 1 时不可释音（满踩保持）。
export function releaseFrames(original, depth){
  if (eq(depth,ONE)) return Infinity;
  return Math.ceil(original/(1-toNumber(depth)));
}

function cloneVoice(v){
  return {...v,g0:v.g0?{...v.g0}:v.g0};
}
function cloneState(s){
  return {
    frame:s.frame, depth:{...s.depth}, shifts:s.shifts, maximum:s.maximum,
    voices:s.voices.map(cloneVoice),
    graveyard:new Map(s.graveyard),
    snapshots:s.snapshots.map((row)=>({frame:row.frame,depth:{...row.depth},voices:row.voices.map(cloneVoice)}))
  };
}

// 声部当前瞬时增益。
export function gainAt(voice, frame){
  if (voice.held) return ONE;
  if (eq(voice.depth,ONE)) return voice.g0;          // 满踩保持：冻结在离键增益
  const t=frame-voice.relFrame;
  if (t<=0) return voice.g0;             // 松键/换档当帧保持在起点增益
  if (t>=voice.relLen) return ZERO;      // 释音末帧归零，下一帧由“清自然结束者”腾位
  // g0 * (1 - t/N)，全程精确分数。
  return mul(voice.g0,frac(voice.relLen-t,voice.relLen));
}
function naturallyEnded(voice, frame){
  if (voice.held || eq(voice.depth,ONE)) return false;
  const t=frame-voice.relFrame;
  return t>=voice.relLen; // relLen=0 时下一帧即自然结束并腾位
}

// 抢位候选类别：0=释音中，1=离键被保持（满踩冻结），2=仍按住。
function candidateClass(voice, frame){
  void frame;
  if (voice.held) return 2;
  if (voice.relLen===Infinity) return 1;
  return 0;
}
function preemptCandidate(voices, frame){
  let pick=0;
  for (let i=1;i<voices.length;i+=1){
    const a=voices[i], b=voices[pick];
    const ca=candidateClass(a,frame), cb=candidateClass(b,frame);
    if (ca!==cb){ if (ca<cb) pick=i; continue; }
    if (a.onFrame!==b.onFrame){ if (a.onFrame<b.onFrame) pick=i; continue; }
    if (a.order<b.order) pick=i; // 同类按起音时间，再按谱序
  }
  return pick;
}

// 把某一帧的最终深度作用到声部。换档从瞬时增益重算；同档不续时（不重算）。
// 仅处理已离键声部：按住声部尚未进入释音，其深度在离键帧才首次生效。
// 瞬时增益取当帧值：读旧释音曲线在本帧的增益，再以它为新曲线起点（t=0）。
function applyDepth(voices, frame, oldDepth, newDepth){
  const changed=!eq(oldDepth,newDepth);
  for (const v of voices){
    if (v.held || eq(v.depth,newDepth)) continue;
    const instant=gainAt(v,frame);
    if (eq(newDepth,ONE)){
      v.g0=instant; v.relFrame=frame; v.relLen=Infinity; v.depth=ONE; // 满踩保持
    }else if (v.relLen===Infinity || changed){
      v.g0=instant;
      v.relFrame=frame;
      v.relLen=releaseFrames(v.release,newDepth);
      v.depth={...newDepth};
    }
  }
}

// 推进一帧。events 仅在动作帧提供：{depth:允许的档位, releases:[strikeId], strikes:[{...}], witnesses:{id:增益分数}}。
export function step(prev, events){
  const s=cloneState(prev);
  const frame=prev.frame+1;
  s.frame=frame;

  // 1) 先清自然结束者（上一帧末已归零的释音声部）。
  for (let i=s.voices.length-1;i>=0;i-=1){
    if (naturallyEnded(s.voices[i],frame)){
      const gone=s.voices.splice(i,1)[0];
      s.graveyard.set(gone.id,{gain:ZERO,reason:'自然结束',endFrame:frame,onFrame:gone.onFrame,order:gone.order});
    }
  }

  // 2) 确定本帧最终深度（深度初始为零，仅动作帧可取许可档位，其余帧沿用）。
  const oldDepth={...s.depth};
  if (events?.depth!==undefined){
    requireValue(isFrac(events.depth)&&cmp(events.depth,ONE)<=0 && cmp(events.depth,ZERO)>=0,'踏板深度须是 0 至 1 的分数');
    s.depth={...events.depth};
    if (!eq(oldDepth,s.depth)) s.shifts+=1;
  }
  const newDepth=s.depth;

  // 3) 当帧松键的声部先登记离键，再把最终深度统一用于已离键和当帧松键的声部。
  for (const id of events?.releases??[]){
    const v=s.voices.find((candidate)=>candidate.id===id);
    if (v && v.held){
      v.held=false; v.offFrame=frame;
      v.g0=ONE; // 松键当帧增益仍为 1，线性释音从下一帧开始
      v.relFrame=frame;
      v.relLen=releaseFrames(v.release,newDepth);
      v.depth={...newDepth};
    }
  }
  applyDepth(s.voices,frame,oldDepth,newDepth);

  // 4) 零时长释音先腾位：松键帧增益仍为 g0（线性释音从下一帧才衰减），
  //    因此 R=0 的声部留到下一帧“清自然结束者”；这里只清重算后起点增益已为零者。
  for (let i=s.voices.length-1;i>=0;i-=1){
    const v=s.voices[i];
    if (!v.held && !eq(v.depth,ONE) && eq(v.g0,ZERO)){
      s.voices.splice(i,1);
      s.graveyard.set(v.id,{gain:ZERO,reason:'零时长释音',endFrame:frame,onFrame:v.onFrame,order:v.order});
    }
  }

  // 5) 按谱序接新键；满员则按 释音中→离键被保持→仍按住 抢位。
  for (const strike of events?.strikes??[]){
    if (s.voices.length>=prev.maximum){
      const index=preemptCandidate(s.voices,frame);
      const gone=s.voices.splice(index,1)[0];
      s.graveyard.set(gone.id,{gain:ZERO,reason:'抢位',endFrame:frame,onFrame:gone.onFrame,order:gone.order});
    }
    s.voices.push({
      id:strike.id,key:strike.key,onFrame:frame,offFrame:null,order:strike.order,
      held:true,release:strike.release,g0:ONE,relFrame:frame,relLen:releaseFrames(strike.release,newDepth),depth:{...newDepth}
    });
  }

  // 6) 见证在接完新键后读取：已结束或被抢的键击只能见证到零；同帧共用一个演奏状态。
  const witnessFailures=[];
  for (const [id,wanted] of Object.entries(events?.witnesses??{})){
    const voice=s.voices.find((candidate)=>candidate.id===id);
    const actual=voice?gainAt(voice,frame):(s.graveyard.get(id)?.gain??ZERO);
    if (!eq(actual,wanted)){
      witnessFailures.push({id,wanted:{...wanted},actual:{...actual},
        state:voice?voiceStateLabel(voice,frame):(s.graveyard.get(id)?.reason??'不存在')});
    }
  }
  s.snapshots.push({frame,depth:{...newDepth},voices:s.voices.map(cloneVoice)});
  return {state:s,witnessFailures};
}

export function voiceStateLabel(voice, frame){
  if (voice.held) return '仍按住';
  if (eq(voice.depth,ONE)) return '离键被保持';
  return naturallyEnded(voice,frame)?'自然结束':'释音中';
}

export function initialState(maximum){
  // 虚拟起点帧 -1：第一次 step 落到帧 0，使事件帧号与场景毫秒帧完全对齐。
  return {frame:-1,depth:{...ZERO},shifts:0,maximum,voices:[],graveyard:new Map(),snapshots:[]};
}
