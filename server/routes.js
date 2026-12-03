import {resolve, sep} from 'node:path';
import {mimeType} from './mime.js';
export function route(url, directory) {
  let path;
  try {
    path = decodeURIComponent(new URL(url, 'http://local.invalid').pathname);
  } catch {
    return null;
  }
  if (path === '/') path = '/index.html';
  if (!/^\/(?:[a-z0-9_-]+\/)*[a-z0-9_.-]+$/i.test(path)) return null;
  const file = resolve(directory, `.${path}`);
  const mime = mimeType(file);
  return mime && file.startsWith(directory + sep) ? {file, mime} : null;
}
