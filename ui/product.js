import {demo} from '../domain/demo.js';
import {renderScore} from '../domain/compile.js';
import {encodeWave} from '../domain/wave.js';
import {report} from '../domain/trace-report.js';
import {byId} from './document.js';
import {waveform} from './waveform.js';
import {bindAudio} from './listen.js';
import {showTable} from './table.js';
import {showDownloads} from './actions.js';
export {demo};
export const run=renderScore;
export function mount(output) {
  const bytes=encodeWave(output);
  bindAudio(byId('audio'),bytes); waveform(byId('levels'),output);
  const summary=report(output);
  byId('meter').textContent=`${summary.sampleRate} Hz · 左峰值 ${summary.leftPeak.toFixed(3)} · 右峰值 ${summary.rightPeak.toFixed(3)} · 过载 ${summary.clipped} 帧`;
  showTable(byId('voices'),['音高','样本','开始帧','结束帧','前导','状态'],summary.voices.map(v=>[v.key,v.sample,v.start,v.exit,v.lead??'',v.reason]));
  showDownloads(byId('downloads'),[{label:'下载 WAV',file:()=>({name:'keymap.wav',mime:'audio/wav',bytes})},{label:'下载声部清单',file:()=>({name:'keymap-voices.json',mime:'application/json',bytes:JSON.stringify(summary,null,2)})}]);
}
