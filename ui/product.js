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

function formatDeviations(deviations) {
  return Object.entries(deviations ?? {})
    .map(([key,cents])=>`${key}:${cents>0?'+':''}${cents}`)
    .join(' ');
}

function tuningRows(tuning) {
  if (!tuning) return [['未启用', '沿用旧规则试听与 WAV', '—', '—', '—']];
  return tuning.frames.map((frame)=>[
    frame.frame,
    frame.keys.join(','),
    formatDeviations(frame.deviations),
    frame.loss,
    (frame.tails ?? []).map((tail)=>`${tail.key}:${tail.cents>0?'+':''}${tail.cents}`).join(' ') || '—'
  ]);
}

export function mount(output) {
  const bytes=encodeWave(output);
  bindAudio(byId('audio'),bytes); waveform(byId('levels'),output);
  const summary=report(output);
  const tuningText=summary.tuning?.enabled
    ? ` · 调律上限 ±${summary.tuning.maxCents} 音分/步幅 ${summary.tuning.step} · 全谱最坏损失 ${summary.tuning.maxLoss}`
    : ' · 未启用调律';
  byId('meter').textContent=`${summary.sampleRate} Hz · 左峰值 ${summary.leftPeak.toFixed(3)} · 右峰值 ${summary.rightPeak.toFixed(3)} · 过载 ${summary.clipped} 帧${tuningText}`;
  showTable(byId('voices'),['音高','样本','开始帧','结束帧','状态'],summary.voices.map(v=>[v.key,v.sample,v.start,v.exit,v.reason]));
  showTable(byId('tuning'),['帧','获位键组','共用偏差（音分）','本帧最大损失','松键尾音偏差'],tuningRows(summary.tuning));
  const downloads=[{label:'下载 WAV',file:()=>({name:'keymap.wav',mime:'audio/wav',bytes})},{label:'下载声部清单',file:()=>({name:'keymap-voices.json',mime:'application/json',bytes:JSON.stringify(summary,null,2)})}];
  if (summary.tuning?.enabled) {
    downloads.push({label:'下载逐帧调律 JSON',file:()=>({name:'keymap-tuning.json',mime:'application/json',bytes:JSON.stringify(summary.tuning,null,2)})});
  }
  showDownloads(byId('downloads'),downloads);
}
