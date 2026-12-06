import {byId} from './document.js';
import {parseDraft, readDraft} from './editor.js';
import {demo, run, mount} from './product.js';
import {tuningAcceptanceScenario} from '../domain/tuning-demo.js';
const editor = byId('source');
const status = byId('status');
const sample = () => { editor.value = JSON.stringify(demo()); };
function renderDraft() {
  try {
    const result = run(parseDraft(editor));
    mount(result);
    status.textContent = '已更新';
  } catch (error) {
    status.textContent = error.message;
  }
}
byId('apply').addEventListener('click', renderDraft);
byId('sample').addEventListener('click', () => { sample(); renderDraft(); });
byId('tuning-sample').addEventListener('click', () => {
  editor.value = JSON.stringify(tuningAcceptanceScenario(), null, 2);
  renderDraft();
});
byId('upload').addEventListener('change', async (event) => {
  const input = event.currentTarget;
  try {
    if (input.files.length) editor.value = await readDraft(input.files[0]);
    renderDraft();
  } catch (error) {
    status.textContent = error.message;
  } finally {
    input.value = '';
  }
});
sample();
renderDraft();
