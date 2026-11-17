// Modo desarrollo: compila el panel/widget en vivo y reinicia el servidor al guardar.
import { spawn } from 'node:child_process';

const run = (args) => spawn(process.execPath, args, { stdio: 'inherit' });
const children = [run(['scripts/build-web.mjs', '--watch']), run(['--import', 'tsx', '--watch', 'src/index.ts'])];
const stop = () => {
  children.forEach((c) => c.kill());
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
