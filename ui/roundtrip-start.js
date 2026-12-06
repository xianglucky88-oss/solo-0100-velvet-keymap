import {byId, node} from './document.js';
import {showDownloads} from './actions.js';
import {buildCanonicalFixtures, canonicalWorkOrder} from '../domain/roundtrip-fixtures.js';
import {createRecordingCatalog} from '../domain/wav-material.js';
import {deliverRoundtrip} from '../domain/roundtrip-render.js';
import {encodeCuedWave} from '../domain/cued-wave.js';

const catalog = createRecordingCatalog();
const status = byId('status');
const catalogStatus = byId('catalogStatus');
const evidence = byId('evidence');
const audio = byId('audio');
const downloads = byId('downloads');
let lastSuccess = null; // {bytes, report, threshold} —— 冲突时保留的旧试奏

function refreshCatalogStatus() {
  const parts = catalog.list().map((rec) => `${rec.id}:${rec.roundtrips.map((c) => `#${c.id}[${c.first},${c.last}]`).join('/') || '普通'}`);
  catalogStatus.textContent = parts.length ? `已载录音 ${parts.join('；')}` : '尚未载入录音';
}

function loadBuiltin() {
  const fixtures = buildCanonicalFixtures();
  catalog.load('A', fixtures.A.bytes);
  catalog.load('B', fixtures.B.bytes);
  refreshCatalogStatus();
}

function renderEvidence(report) {
  evidence.replaceChildren();
  const table = node('table');
  const head = node('thead');
  const headRow = node('tr');
  for (const label of ['键击', '录音', '候选', 'cue 帧', '是否到尾音', '退出帧', '状态']) {
    headRow.append(node('th', label));
  }
  head.append(headRow);
  const body = node('tbody');
  for (const row of report.trace) {
    const tr = node('tr');
    for (const value of [row.note, row.sample, row.loopId ?? '—', row.cueFrame ?? '—', row.reachedTail ? '是' : '否', row.exit ?? '—', row.reason]) {
      tr.append(node('td', String(value)));
    }
    body.append(tr);
  }
  table.append(head, body);
  evidence.append(table);
}

function renderConflict(result) {
  evidence.replaceChildren();
  const table = node('table');
  const headRow = node('tr');
  for (const label of ['ID 序列', 'A 剪辑帧', 'B 剪辑帧', '满足', '失败原因']) headRow.append(node('th', label));
  const head = node('thead');
  head.append(headRow);
  const body = node('tbody');
  for (const item of result.evaluated) {
    const tr = node('tr');
    tr.append(node('td', `(${item.idSequence.join(',')})`));
    tr.append(node('td', String(item.clips.keyA ?? '—')));
    tr.append(node('td', String(item.clips.keyB ?? '—')));
    tr.append(node('td', item.ok ? '是' : '否'));
    tr.append(node('td', item.failures.join('；') || ''));
    body.append(tr);
  }
  table.append(head, body);
  evidence.append(table);
  byId('summary').textContent = `冲突：${result.reason}。${lastSuccess ? '已保留上次成功试奏与 WAV。' : '尚无成功试奏。'}`;
}

function runDelivery() {
  const threshold = Number(byId('threshold').value);
  const maximum = Number(byId('maximum').value);
  const release = Number(byId('release').value);
  if (!Number.isFinite(threshold) || !Number.isFinite(maximum) || !Number.isFinite(release)) {
    status.textContent = '工单参数无效';
    return;
  }
  status.textContent = '联选与渲染中…';
  try {
    const workOrder = canonicalWorkOrder(threshold, {maximum, release});
    const result = deliverRoundtrip(workOrder, catalog);
    if (result.status === 'conflict') {
      status.textContent = `无解冲突（阈值 ${threshold}）：保留旧试奏`;
      renderConflict(result);
      return;
    }
    const wav = encodeCuedWave({samples: result.render.frames, rate: result.render.rate, cues: result.render.cues});
    const report = {
      status: 'selected', idSequence: result.idSequence, assignment: result.assignment,
      cues: result.render.cues, trace: result.render.trace, metrics: result.render.metrics,
    };
    lastSuccess = {bytes: wav, report, threshold};
    const url = URL.createObjectURL(new Blob([wav], {type: 'audio/wav'}));
    const oldUrl = audio.src;
    audio.src = url;
    if (oldUrl?.startsWith('blob:')) URL.revokeObjectURL(oldUrl);
    showDownloads(downloads, [
      {label: `下载带 cue 的 WAV（差≥${threshold}）`, file: () => ({name: `roundtrip-diff${threshold}.wav`, mime: 'audio/wav', bytes: wav})},
      {label: '下载交付报告 JSON', file: () => ({name: 'roundtrip-report.json', mime: 'application/json', bytes: JSON.stringify(report, null, 2)})},
    ]);
    byId('summary').textContent = `联选序列 (${result.idSequence.join(',')})；cue 帧 ${result.render.cues.map((c) => `${c.partId}@${c.frame}`).join('，')}；峰值 ${result.render.metrics.peak.toFixed(3)}`;
    renderEvidence(report);
    status.textContent = '已交付：试听与下载为同一渲染方案（WAV 含标准 cue）';
  } catch (error) {
    status.textContent = `交付失败：${error.message}${lastSuccess ? '；保留上次成功试奏' : ''}`;
  }
}

byId('fixtures').addEventListener('click', () => {
  loadBuiltin();
  runDelivery();
});
byId('deliver').addEventListener('click', runDelivery);
for (const [inputId, recId] of [['fileA', 'A'], ['fileB', 'B']]) {
  byId(inputId).addEventListener('change', async (event) => {
    const file = event.currentTarget.files?.[0];
    if (!file) return;
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const result = catalog.load(recId, bytes);
      if (!result.ok) throw result.error;
      refreshCatalogStatus();
      status.textContent = `已载入 ${file.name} 作为录音 ${recId}`;
    } catch (error) {
      status.textContent = `录音 ${recId} 无效，已保留原已载样本：${error.message}`;
    } finally {
      event.currentTarget.value = '';
    }
  });
}

loadBuiltin();
runDelivery();
