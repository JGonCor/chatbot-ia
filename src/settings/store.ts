import { EventEmitter } from 'node:events';
import { get, run, now } from '../db/database.js';
import { decrypt, encrypt, isEncrypted, randomToken } from '../lib/crypto.js';
import { env } from '../env.js';
import {
  SECRET_PATHS,
  SECRET_PLACEHOLDER,
  settingsSchemas,
  AI_PROVIDERS,
  WHATSAPP_MODES,
  type SettingsKey,
  type SettingsMap,
  type AiProviderId,
  type WhatsAppMode,
} from './schema.js';

type Obj = Record<string, unknown>;

function getPath(obj: Obj, path: string): unknown {
  return path.split('.').reduce<unknown>((acc, k) => (acc && typeof acc === 'object' ? (acc as Obj)[k] : undefined), obj);
}

function setPath(obj: Obj, path: string, value: unknown): void {
  const keys = path.split('.');
  let cur: Obj = obj;
  for (const k of keys.slice(0, -1)) {
    if (!cur[k] || typeof cur[k] !== 'object') cur[k] = {};
    cur = cur[k] as Obj;
  }
  cur[keys[keys.length - 1]!] = value;
}

const clone = <T>(v: T): T => structuredClone(v);

/** Valores que vienen de variables de entorno y se usan si el panel no define otros. */
function envFallbacks(key: SettingsKey): { path: string; value: unknown }[] {
  const out: { path: string; value: unknown }[] = [];
  const add = (path: string, value: unknown) => value !== undefined && out.push({ path, value });
  if (key === 'ai') {
    if (env.AI_PROVIDER && (AI_PROVIDERS as readonly string[]).includes(env.AI_PROVIDER)) add('provider', env.AI_PROVIDER as AiProviderId);
    add('apiKey', env.AI_API_KEY);
    add('model', env.AI_MODEL);
    add('baseUrl', env.AI_BASE_URL);
    add('transcription.provider', env.TRANSCRIPTION_PROVIDER);
    add('transcription.apiKey', env.TRANSCRIPTION_API_KEY);
    add('transcription.model', env.TRANSCRIPTION_MODEL);
  }
  if (key === 'channels') {
    if (env.WHATSAPP_MODE && (WHATSAPP_MODES as readonly string[]).includes(env.WHATSAPP_MODE)) add('whatsapp.mode', env.WHATSAPP_MODE as WhatsAppMode);
    add('whatsapp.cloud.phoneNumberId', env.WA_PHONE_NUMBER_ID);
    add('whatsapp.cloud.businessAccountId', env.WA_BUSINESS_ACCOUNT_ID);
    add('whatsapp.cloud.accessToken', env.WA_ACCESS_TOKEN);
    add('whatsapp.cloud.appSecret', env.WA_APP_SECRET);
    add('whatsapp.cloud.verifyToken', env.WA_VERIFY_TOKEN);
    add('whatsapp.cloud.graphVersion', env.WA_GRAPH_VERSION);
  }
  return out;
}

class SettingsStore extends EventEmitter {
  private cache = new Map<SettingsKey, unknown>();

  /** Valor almacenado (con secretos cifrados), validado y con valores por defecto. */
  private readStored<K extends SettingsKey>(key: K): SettingsMap[K] {
    const row = get<{ value: string }>('SELECT value FROM settings WHERE key = ?', key);
    const parsed = row ? (JSON.parse(row.value) as unknown) : {};
    const result = settingsSchemas[key].safeParse(parsed);
    return (result.success ? result.data : settingsSchemas[key].parse({})) as SettingsMap[K];
  }

  /** Configuración efectiva: secretos descifrados y variables de entorno aplicadas donde el panel está vacío. */
  get<K extends SettingsKey>(key: K): SettingsMap[K] {
    const cached = this.cache.get(key);
    if (cached) return cached as SettingsMap[K];
    const value = clone(this.readStored(key)) as unknown as Obj;
    for (const path of SECRET_PATHS[key]) {
      const v = getPath(value, path);
      if (isEncrypted(v)) {
        try {
          setPath(value, path, decrypt(v));
        } catch {
          setPath(value, path, '');
        }
      }
    }
    for (const fb of envFallbacks(key)) {
      const current = getPath(value, fb.path);
      if (current === '' || current === undefined || (fb.path.endsWith('mode') && current === 'off') || (fb.path === 'provider' && !getPath(value, 'apiKey'))) {
        setPath(value, fb.path, fb.value);
      }
    }
    const final = settingsSchemas[key].parse(value) as SettingsMap[K];
    this.cache.set(key, final);
    return final;
  }

  /** Versión para el panel: secretos ocultos e indicación de qué viene de variables de entorno. */
  forAdmin<K extends SettingsKey>(key: K): { value: SettingsMap[K]; envManaged: string[] } {
    const stored = clone(this.readStored(key)) as unknown as Obj;
    for (const path of SECRET_PATHS[key]) {
      const v = getPath(stored, path);
      setPath(stored, path, v ? SECRET_PLACEHOLDER : '');
    }
    const envManaged = envFallbacks(key)
      .filter((fb) => {
        const v = getPath(stored, fb.path);
        return v === '' || v === undefined;
      })
      .map((fb) => fb.path);
    return { value: stored as unknown as SettingsMap[K], envManaged };
  }

  /** Guarda la configuración validada. Los secretos con el marcador conservan su valor previo. */
  set<K extends SettingsKey>(key: K, input: unknown): SettingsMap[K] {
    const previous = this.readStored(key) as unknown as Obj;
    const data = clone((input ?? {}) as Obj);
    for (const path of SECRET_PATHS[key]) {
      const v = getPath(data, path);
      if (v === SECRET_PLACEHOLDER) setPath(data, path, getPath(previous, path) ?? '');
    }
    const parsed = settingsSchemas[key].parse(data) as unknown as Obj;
    for (const path of SECRET_PATHS[key]) {
      const v = getPath(parsed, path);
      if (typeof v === 'string' && v && !isEncrypted(v)) setPath(parsed, path, encrypt(v));
    }
    run(
      'INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at',
      key,
      JSON.stringify(parsed),
      now(),
    );
    this.cache.delete(key);
    this.emit('change', key);
    return this.get(key);
  }

  isConfigured(key: SettingsKey): boolean {
    return !!get('SELECT 1 FROM settings WHERE key = ?', key);
  }

  /** Garantiza valores generados automáticamente (clave pública del widget, token de verificación). */
  ensureGenerated(): void {
    const channels = this.forAdmin('channels').value;
    let changed = false;
    if (!channels.widget.publicKey) {
      channels.widget.publicKey = 'pk_' + randomToken(18);
      changed = true;
    }
    if (!channels.whatsapp.cloud.verifyToken && !env.WA_VERIFY_TOKEN) {
      channels.whatsapp.cloud.verifyToken = randomToken(18);
      changed = true;
    }
    if (changed) this.set('channels', channels);
  }
}

export const settings = new SettingsStore();
