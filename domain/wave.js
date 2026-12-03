function signedSample(n) {
  return Math.round(Math.max(-1,Math.min(1,n))*(n<0?32768:32767));
}
export function encodeWave({left,right,rate}) {
  const dataLength=left.length*4;
  const buffer=new ArrayBuffer(44+dataLength);
  const view=new DataView(buffer);
  const field=(offset,text)=>[...text].forEach((ch,i)=>view.setUint8(offset+i,ch.charCodeAt(0)));
  field(0,'RIFF'); view.setUint32(4,36+dataLength,true); field(8,'WAVE'); field(12,'fmt ');
  view.setUint32(16,16,true); view.setUint16(20,1,true); view.setUint16(22,2,true);
  view.setUint32(24,rate,true); view.setUint32(28,rate*4,true); view.setUint16(32,4,true); view.setUint16(34,16,true);
  field(36,'data'); view.setUint32(40,dataLength,true);
  for (let i=0;i<left.length;i+=1) {view.setInt16(44+i*4,signedSample(left[i]),true);view.setInt16(46+i*4,signedSample(right[i]),true);}
  return new Uint8Array(buffer);
}
