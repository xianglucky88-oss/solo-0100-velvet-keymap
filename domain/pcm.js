import {integer, list, requireValue} from '../core/validation.js';
export function pcmData(input) {
  if (Array.isArray(input.pcm)) {
    const samples=list(input.pcm,2,96000,'样本 PCM');
    return Float32Array.from(samples,(n)=>integer(n,-32768,32767,'PCM 值')/32768);
  }
  requireValue(typeof input.pcm16 === 'string' && input.pcm16.length <= 256000,'须提供单声道 PCM 数组或 PCM16 Base64');
  const raw=atob(input.pcm16);
  requireValue(raw.length >= 4 && raw.length % 2 === 0,'PCM16 字节数无效');
  const source=new DataView(Uint8Array.from(raw,(ch)=>ch.charCodeAt(0)).buffer);
  return Float32Array.from({length:source.byteLength/2},(_,i)=>source.getInt16(i*2,true)/32768);
}
