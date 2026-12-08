import {demo} from '../domain/demo.js';
import {renderScore} from '../domain/compile.js';
import {encodeWave} from '../domain/wave.js';
import {report} from '../domain/trace-report.js';
import {byId, node} from './document.js';
import {waveform} from './waveform.js';
import {bindAudio} from './listen.js';
import {showTable} from './table.js';
import {showDownloads} from './actions.js';
export {demo};
export const run = renderScore;

function stemWave(output, stem) {
  return encodeWave({left: stem.left, right: stem.right, rate: output.rate});
}

export function mount(output) {
  const bytes = encodeWave(output);
  bindAudio(byId('audio'), bytes);
  waveform(byId('levels'), output);
  const summary = report(output);
  byId('meter').textContent =
    `${summary.sampleRate} Hz · 左峰值 ${summary.leftPeak.toFixed(3)} · 右峰值 ${summary.rightPeak.toFixed(3)} · 过载 ${summary.clipped} 帧 · 必保区外可播 ${summary.allocation.score} 帧`;
  showTable(byId('voices'), ['音高', '样本', '开始帧', '结束帧', '状态'],
    summary.voices.map(v => [v.key, v.sample, v.start, v.exit, v.reason]));

  showTable(byId('groups'), ['共鸣对', '起声帧', '收尾帧', '发声帧', '衰减帧', '散组帧', '声道界拒绝'],
    summary.groups.map(g => [
      g.pair.join('/'), g.start, g.end, g.presentFrames, g.fadeFrames,
      g.fades.join(','), g.boundsRejected.map(r => r.frame).join(',')
    ]));

  const downloads = [
    {label: '下载主音+共鸣 WAV', file: () => ({name: 'keymap.wav', mime: 'audio/wav', bytes})},
    {label: '下载主音 WAV', file: () => ({name: 'keymap-main.wav', mime: 'audio/wav', bytes: stemWave(output, output.stems.main)})},
    {label: '下载共鸣尾音 WAV', file: () => ({name: 'keymap-resonance.wav', mime: 'audio/wav', bytes: stemWave(output, output.stems.resonance)})},
    {label: '下载声部清单', file: () => ({name: 'keymap-voices.json', mime: 'application/json', bytes: JSON.stringify(summary, null, 2)})}
  ];
  for (const [key, stem] of Object.entries(output.solo ?? {})) {
    downloads.push({
      label: `单听共鸣 ${stem.pair.join('/')} WAV`,
      file: () => ({name: `keymap-solo-${key.replace('|', '-')}.wav`, mime: 'audio/wav', bytes: stemWave(output, stem)})
    });
  }
  showDownloads(byId('downloads'), downloads);

  mountLocator(byId('locator'), output);
}

// 逐帧定位：选择共鸣组与帧，显示该组当时左右声道实际样值与状态。
function mountLocator(container, output) {
  container.replaceChildren();
  const soloKeys = Object.keys(output.solo ?? {});
  if (soloKeys.length === 0) {
    container.append(node('p', '当前素材没有共鸣组。'));
    return;
  }
  const select = node('select');
  for (const key of soloKeys) {
    const option = node('option', `共鸣 ${output.solo[key].pair.join('/')}`);
    option.value = key;
    select.append(option);
  }
  const frameInput = document.createElement('input');
  frameInput.type = 'number';
  frameInput.min = 0;
  frameInput.max = output.left.length - 1;
  frameInput.value = 0;
  const readout = node('p', '');
  const refresh = () => {
    const key = select.value;
    const stem = output.solo[key];
    const frame = Math.max(0, Math.min(output.left.length - 1, Number(frameInput.value) || 0));
    frameInput.value = frame;
    const inGroup = stem.frames.includes(frame);
    readout.textContent = `帧 ${frame}（${(frame * 1000 / output.rate).toFixed(2)} ms）· ` +
      `左 ${stem.left[frame].toFixed(5)} · 右 ${stem.right[frame].toFixed(5)} · ` +
      (inGroup ? '该组本帧发声' : '该组本帧静默');
  };
  select.addEventListener('change', refresh);
  frameInput.addEventListener('input', refresh);
  container.append(node('label', '选择共鸣组 '), select, node('label', ' 定位帧 '), frameInput, readout);
  refresh();
}
