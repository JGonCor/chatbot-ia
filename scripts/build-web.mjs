// Compila el panel de administración, el widget y la página de chat en dist/public.
import { build, context } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';

const watch = process.argv.includes('--watch');
const out = path.resolve('dist/public');
const tablerDir = path.resolve('node_modules/@tabler/icons/icons/outline');
const interDir = path.resolve('node_modules/@fontsource-variable/inter/files');

const copies = [
  ['web/admin/index.html', 'admin/index.html'],
  ['web/admin/styles.css', 'admin/styles.css'],
  ['web/chat/chat.html', 'chat/index.html'],
  ['web/chat/chat.css', 'chat/chat.css'],
  ['web/chat/embed.js', 'chat/embed.js'],
  [path.join(interDir, 'inter-latin-wght-normal.woff2'), 'fonts/inter-latin.woff2'],
  [path.join(interDir, 'inter-latin-ext-wght-normal.woff2'), 'fonts/inter-latin-ext.woff2'],
];

function copyStatic() {
  for (const [from, to] of copies) {
    const dest = path.join(out, to);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(from, dest);
  }
}

/** import x from 'tabler:home' → contenido interno del SVG de Tabler (solo los íconos usados). */
const tablerIcons = {
  name: 'tabler-icons',
  setup(b) {
    b.onResolve({ filter: /^tabler:/ }, (args) => {
      const name = args.path.slice('tabler:'.length);
      if (!/^[a-z0-9-]+$/.test(name)) return { errors: [{ text: `Nombre de ícono inválido: ${name}` }] };
      return { path: path.join(tablerDir, `${name}.svg`), namespace: 'tabler' };
    });
    b.onLoad({ filter: /.*/, namespace: 'tabler' }, async (args) => {
      const svg = await fs.promises.readFile(args.path, 'utf8');
      const body = svg
        .replace(/^[\s\S]*?<svg[^>]*>/, '')
        .replace(/<\/svg>\s*$/, '')
        .replace(/<path stroke="none" d="M0 0h24v24H0z" fill="none"\s*\/>/, '')
        .replace(/\s+/g, ' ')
        .replace(/>\s+</g, '><')
        .trim();
      return { contents: `export default ${JSON.stringify(body)};`, loader: 'js' };
    });
  },
};

const common = { bundle: true, format: 'iife', minify: !watch, sourcemap: watch ? 'inline' : false, logLevel: 'info', legalComments: 'none', plugins: [tablerIcons] };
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
