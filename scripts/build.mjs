import { build } from 'esbuild';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
const text = (p) => readFileSync(p, 'utf8');
async function bundle(name, define = {}) {
  const answer = await build({
    entryPoints: ['src/' + name + '.mjs'],
    write: false,
    platform: 'browser',
    minify: true,
    format: 'iife',
    target: 'es2022',
    bundle: true,
    legalComments: 'inline',
    define,
  });
  return answer.outputFiles[0].text;
}
const worker = await bundle('scan');
const app = await bundle('app', { WORKER_SOURCE: JSON.stringify(worker) });
const script = app.replace(/<\/script/gi, '<\\/script');
const hash = createHash('sha256').update(script).digest('base64');
const html = text('src/index.html')
  .replace('SCRIPT_HASH', () => hash)
  .replace('/* styles */', () => text('src/design.css'))
  .replace(/<script>\s*\/\* replay \*\/\s*<\/script>/, () => '<script>' + script + '</script>')
  .replace('MIT_TEXT', () => text('LICENSE'))
  .replace('MPL_TEXT', () =>
    text('node_modules/mediabunny/LICENSE').replaceAll('&', '&amp;').replaceAll('<', '&lt;'),
  );
if (
  !html.includes('<script>' + script + '</script>') ||
  !html.includes('MIT License') ||
  !html.includes('Mozilla Public License Version 2.0') ||
  html.includes('/* styles */')
) {
  throw Error('Build failed to include the script, styles or licensing text.');
}
mkdirSync('dist', { recursive: true });
writeFileSync('dist/index.html', html);
console.log('Built dist/index.html (' + Math.ceil(Buffer.byteLength(html) / 1024) + ' KiB).');
