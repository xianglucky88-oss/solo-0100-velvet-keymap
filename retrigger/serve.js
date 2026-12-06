import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {resolve, join, normalize, extname, dirname} from 'node:path';
import {fileURLToPath} from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..', 'artifacts', 'retrigger');
const port = Number(process.env.RETRIGGER_PORT ?? 8081);
const host = process.env.HOST ?? '127.0.0.1';
const mime = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wav': 'audio/wav',
  '.css': 'text/css; charset=utf-8'
};

createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${host}:${port}`);
    let rel = decodeURIComponent(url.pathname);
    if (rel === '/') rel = '/audition.html';
    const file = normalize(join(root, rel));
    if (!file.startsWith(root)) {
      res.writeHead(403).end('Forbidden');
      return;
    }
    const data = await readFile(file);
    res.writeHead(200, {
      'Content-Type': mime[extname(file).toLowerCase()] ?? 'application/octet-stream',
      'Content-Length': data.length,
      'X-Content-Type-Options': 'nosniff'
    });
    res.end(data);
  } catch {
    res.writeHead(404, {'Content-Type': 'text/plain; charset=utf-8'}).end('Not found');
  }
}).listen(port, host, () => {
  console.log(`复击试听: http://${host}:${port}/audition.html`);
});
