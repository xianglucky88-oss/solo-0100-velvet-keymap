import {node} from './document.js';
import {saveFile} from './download.js';
export function showDownloads(container, downloads) {
  container.replaceChildren(...downloads.map(({label, file}) => {
    const button = node('button', label);
    button.type = 'button';
    button.addEventListener('click', () => saveFile(file()));
    return button;
  }));
}
