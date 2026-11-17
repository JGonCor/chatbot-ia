// Compila el panel de administración, el widget y la página de chat en dist/public.
import { build, context } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';

const watch = process.argv.includes('--watch');
const out = path.resolve('dist/public');

const copies = [
  ['web/admin/index.html', 'admin/index.html'],
  ['web/admin/styles.css', 'admin/styles.css'],
  ['web/chat/chat.html', 'chat/index.html'],
  ['web/chat/chat.css', 'chat/chat.css'],
  ['web/chat/embed.js', 'chat/embed.js'],
];

function copyStatic() {
  for (const [from, to] of copies) {
    const dest = path.join(out, to);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(from, dest);
  }
}

const common = { bundle: true, format: 'iife', minify: !watch, sourcemap: watch ? 'inline' : false, logLevel: 'info', legalComments: 'none' };
const targets = [
  { ...common, entryPoints: ['web/admin/main.ts'], outfile: path.join(out, 'admin/app.js'), target: 'es2022' },
  { ...common, entryPoints: ['web/widget/widget.ts'], outfile: path.join(out, 'widget.js'), target: 'es2019' },
];

copyStatic();
if (watch) {
  for (const t of targets) await (await context(t)).watch();
  for (const [from] of copies) fs.watchFile(from, { interval: 500 }, copyStatic);
  console.log('Observando cambios en web/ …');
} else {
  await Promise.all(targets.map((t) => build(t)));
}
