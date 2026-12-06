// 题目指定的踏板试奏场景。时间单位毫秒（= 模型帧），8000 Hz 下每帧 8 个采样。
import {frac,ZERO,ONE} from './pedal-model.js';

const KEY_A=69; // A4
const KEY_B=71; // B4
export const RATE=8000;
export const MAXIMUM=2;
export const SAMPLES_PER_MS=RATE/1000;

// B、A 分别在 0、1 ms 起音；12 ms 同以增益 1 松键；释音分别 8、4 ms。
// 16 ms 强制满踩并接一枚与 A 同键的新击键 C；32 ms 收尾抬踏。
export function buildScenario({conflict=false}={}){
  const frames=[
    {frame:0, depthChoices:[ZERO], strikes:[{id:'B',key:KEY_B,release:8,order:0}]},
    {frame:1, depthChoices:[ZERO], strikes:[{id:'A',key:KEY_A,release:4,order:1}]},
    {frame:12, depthChoices:[ZERO,frac(1,2)], releases:['B','A'], witnesses:{B:ONE,A:ONE}},
    {frame:16, depthChoices:[ONE], strikes:[{id:'C',key:KEY_A,release:8,order:2}],
      witnesses:conflict?{A:ZERO,B:ZERO}:{A:ZERO,B:frac(1,2)}}
  ];
  return {rate:RATE,maximum:MAXIMUM,endFrame:32,frames};
}

// 长样本：带循环区间的弦样波形，键 69/71 各一枚，长度足以覆盖“长样本续播”核对。
export function buildSampleBank(){
  const stringSample=(id,root,frequency,partials)=>{
    const length=2400; // 300 ms @8000Hz，长于任意一次按住时长
    const loop=[120,length-8];
    const pcm=new Float32Array(length);
    for (let i=0;i<length;i+=1){
      const attack=Math.min(1,i/24);
      const phase=2*Math.PI*frequency*i/RATE;
      pcm[i]=0.55*attack*(Math.sin(phase)+partials*Math.sin(2*phase)+0.18*Math.sin(3*phase));
    }
    return {id,root,rate:RATE,loop,pcm};
  };
  return new Map([
    [KEY_A,stringSample('长弦A',KEY_A,440,0.32)],
    [KEY_B,stringSample('长弦B',KEY_B,493.88,0.28)]
  ]);
}
