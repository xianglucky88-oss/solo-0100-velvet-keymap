export function demo() {
  const sampled=(id,attack,partials)=>({id,root:57,rate:8000,loop:[48,248],pcm:Array.from({length:264},(_,i)=>Math.round(14000*Math.min(1,i/attack)*(Math.sin(i*Math.PI*2*11/200)+partials*Math.sin(i*Math.PI*4*11/200))))});
  const region={low:45,high:80,soft:1,hard:74,gain:.9,pan:-.42,attack:35,decay:90,sustain:.65,release:145};
  return {version:1,rate:16000,maximum:3,samples:[sampled('毡弦',32,.12),sampled('明弦',10,.4)],regions:[{...region,sample:'毡弦'},{...region,soft:75,hard:127,sample:'明弦',pan:.5,attack:12}],crossfade:{low:'毡弦',high:'明弦',soft:75,hard:95,step:10,key:60,length:400},notes:[54,57,61,66,69,62,59,57,54].map((key,i)=>({at:i*165,length:420,key,velocity:i%2===0?68:99}))};
}
