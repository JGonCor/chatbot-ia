// Ejecuta las pruebas con el runner nativo de Node y un entorno aislado.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'chatbot-ia-test-'));
const files = fs.readdirSync('tests').filter((f) => f.endsWith('.test.ts')).map((f) => path.join('tests', f));

const result = spawnSync(process.execPath, ['--test', '--test-concurrency=1', '--import', 'tsx', ...files], {
  stdio: 'inherit',
  env: {
    ...process.env,
    NODE_ENV: 'test',
    LOG_LEVEL: 'error',
    DATA_DIR: dataDir,
    APP_SECRET: 'secreto-de-pruebas',
    PUBLIC_URL: '',
    AI_API_KEY: '',
    AI_PROVIDER: '',
    WHATSAPP_MODE: '',
  },
});
fs.rmSync(dataDir, { recursive: true, force: true });
process.exit(result.status ?? 1);
