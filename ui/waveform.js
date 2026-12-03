export function waveform(canvas,result) {
  const {left,right}=result;
  canvas.width=900; canvas.height=110;
  const cx=canvas.getContext('2d');
  cx.fillStyle='#10151e'; cx.fillRect(0,0,900,110);
  [left,right].forEach((samples,channel)=>{
    cx.strokeStyle=channel?'#ebaa8c':'#d2e680'; cx.beginPath();
    for(let x=0;x<900;x+=1){
      const start=Math.floor(x*samples.length/900), stop=Math.max(start+1,Math.floor((x+1)*samples.length/900));
      let minimum=0, maximum=0;
      for(let i=start;i<stop;i+=1){ minimum=Math.min(minimum,samples[i]); maximum=Math.max(maximum,samples[i]); }
      const center=27+55*channel;
      cx.moveTo(x,center-22*maximum); cx.lineTo(x,center-22*minimum);
    }
    cx.stroke();
  });
}
