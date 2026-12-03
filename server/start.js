import {resolve} from 'node:path';
import {access} from 'node:fs/promises';
import {staticServer} from './serve.js';
const host = process.env.HOST ?? '127.0.0.1';
const port = Number(process.env.PORT ?? 8080);
const directory = resolve('dist');
await access(resolve(directory, 'index.html'));
staticServer(directory).listen(port, host, () => console.log(`http://${host}:${port}`));
