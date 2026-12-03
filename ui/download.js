import {node} from './document.js';
export function saveFile({bytes, mime, name}) {
  const objectUrl = URL.createObjectURL(new Blob([bytes], {type: mime}));
  const anchor = node('a');
  anchor.href = objectUrl;
  anchor.download = name;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}
