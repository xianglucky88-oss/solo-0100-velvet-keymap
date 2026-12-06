import {cp, mkdir, readdir} from 'node:fs/promises';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
const trees = ['core', 'domain', 'ui', 'server', 'tools'];
for (const tree of trees) {
  for (const name of await readdir(tree, {recursive:true})) {
    if (name.endsWith('.js')) execFileSync(process.execPath, ['--check', join(tree, name)], {stdio:'inherit'});
  }
}
await mkdir('dist', {recursive:true});
for (const tree of ['core','domain','ui']) await cp(tree, join('dist', tree), {recursive:true});
for (const file of ['index.html','roundtrip.html','style.css']) await cp(file, join('dist', file));
console.log('浏览器资源已构建至 dist/');
