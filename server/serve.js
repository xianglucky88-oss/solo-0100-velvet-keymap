import {readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {route} from './routes.js';
export function staticServer(directory) {
  return createServer(async (request, response) => {
    if (!['GET','HEAD'].includes(request.method)) {
      response.writeHead(405, {'Allow':'GET, HEAD'}).end();
      return;
    }
    const target = route(request.url, directory);
    try {
      if (!target) throw new Error('not found');
      const bytes = await readFile(target.file);
      response.writeHead(200, {'Content-Type':target.mime,'Content-Length':bytes.length,'X-Content-Type-Options':'nosniff'});
      response.end(request.method === 'HEAD' ? undefined : bytes);
    } catch {
      response.writeHead(404).end();
    }
  });
}
