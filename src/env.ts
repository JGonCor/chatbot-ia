import path from 'node:path';
import fs from 'node:fs';
import { z } from 'zod';

/** Carga un archivo .env sencillo (KEY=valor) sin dependencias externas. */
function loadDotEnv(file: string): void {
  if (!fs.existsSync(file)) return;
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

loadDotEnv(path.resolve(process.cwd(), '.env'));

const optional = z
  .string()
  .optional()
  .transform((v) => (v === undefined || v.trim() === '' ? undefined : v.trim()));

const schema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  HOST: z.string().default('0.0.0.0'),
  /** URL pública del bot (https://bot.midominio.com). Se usa en webhooks, widget y enlaces de imágenes. */
  PUBLIC_URL: optional,
  DATA_DIR: z.string().default('./data'),
  /** Secreto para cifrar claves de API guardadas en la base de datos y firmar sesiones. */
  APP_SECRET: optional,
  ADMIN_EMAIL: optional,
  ADMIN_PASSWORD: optional,
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
  /** Carpeta de semilla a cargar en el primer arranque (por defecto config/seed). */
  SEED_DIR: optional,
  TRUST_PROXY: optional,

  // --- IA (opcional: también se puede configurar desde el panel) ---
  AI_PROVIDER: optional,
  AI_API_KEY: optional,
  AI_MODEL: optional,
  AI_BASE_URL: optional,
  TRANSCRIPTION_PROVIDER: optional,
  TRANSCRIPTION_API_KEY: optional,
  TRANSCRIPTION_MODEL: optional,

  // --- WhatsApp (opcional: también se puede configurar desde el panel) ---
  WHATSAPP_MODE: optional,
  WA_PHONE_NUMBER_ID: optional,
  WA_ACCESS_TOKEN: optional,
  WA_APP_SECRET: optional,
  WA_VERIFY_TOKEN: optional,
  WA_GRAPH_VERSION: optional,
  WA_BUSINESS_ACCOUNT_ID: optional,
  CHROME_PATH: optional,
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  console.error('Variables de entorno inválidas:', parsed.error.issues);
  process.exit(1);
}

export const env = parsed.data;
export const isProd = env.NODE_ENV === 'production';
export const dataDir = path.resolve(process.cwd(), env.DATA_DIR);
export const uploadsDir = path.join(dataDir, 'uploads');

for (const dir of [dataDir, uploadsDir]) fs.mkdirSync(dir, { recursive: true });
