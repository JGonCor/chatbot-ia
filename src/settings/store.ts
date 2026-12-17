import { EventEmitter } from 'node:events';
import { get, run, now } from '../db/database.js';
import { decrypt, encrypt, isEncrypted, randomToken } from '../lib/crypto.js';
import { env } from '../env.js';
import {
  SECRET_PATHS,
  SECRET_PLACEHOLDER,
  settingsSchemas,
  AI_PROVIDERS,
  TRANSCRIPTION_PROVIDERS,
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

/** Proveedor al que pertenece AI_API_KEY (el de AI_PROVIDER o, si no se define, OpenAI). */
function envAiProvider(): AiProviderId {
  return env.AI_PROVIDER && (AI_PROVIDERS as readonly string[]).includes(env.AI_PROVIDER) ? (env.AI_PROVIDER as AiProviderId) : 'openai';
}

interface Fallback {
  path: string;
  value: unknown;
  /** Condición extra para aplicar el valor (además de que el panel lo tenga vacío). */
  when?: (value: Obj, configured: boolean) => boolean;
  /** Se aplica aunque el valor del panel no esté vacío (si `when` lo permite). */
  override?: boolean;
}

const hasAnyKey = (value: Obj) => Object.values((value.apiKeys ?? {}) as Obj).some((v) => typeof v === 'string' && v !== '');

/** Valores que vienen de variables de entorno y se usan si el panel no define otros. */
function envFallbacks(key: SettingsKey): Fallback[] {
  const out: Fallback[] = [];
  const add = (path: string, value: unknown, extra: Omit<Fallback, 'path' | 'value'> = {}) => value !== undefined && out.push({ path, value, ...extra });
  if (key === 'ai') {
    const envProvider = envAiProvider();
    // AI_PROVIDER manda solo mientras el panel no tenga ninguna clave y no se haya elegido
    // otro proveedor: así elegir Ollama o Claude en el panel no queda pisado por el .env.
    if (env.AI_PROVIDER && (AI_PROVIDERS as readonly string[]).includes(env.AI_PROVIDER)) {
      add('provider', envProvider, { override: true, when: (v, configured) => !hasAnyKey(v) && (!configured || v.provider === 'openai') });
    }
    add(`apiKeys.${envProvider}`, env.AI_API_KEY);
    // Modelo y URL del .env solo valen para su proveedor.
    add('model', env.AI_MODEL, { when: (v) => v.provider === envProvider });
    add('baseUrl', env.AI_BASE_URL, { when: (v) => v.provider === envProvider });
    add('transcription.provider', env.TRANSCRIPTION_PROVIDER);
    add('transcription.apiKey', env.TRANSCRIPTION_API_KEY);
    add('transcription.model', env.TRANSCRIPTION_MODEL);
  }
  if (key === 'channels') {
    if (env.WHATSAPP_MODE && (WHATSAPP_MODES as readonly string[]).includes(env.WHATSAPP_MODE)) {
      add('whatsapp.mode', env.WHATSAPP_MODE as WhatsAppMode, { override: true, when: (v) => getPath(v, 'whatsapp.mode') === 'off' });
    }
    add('whatsapp.cloud.phoneNumberId', env.WA_PHONE_NUMBER_ID);
    add('whatsapp.cloud.businessAccountId', env.WA_BUSINESS_ACCOUNT_ID);
    add('whatsapp.cloud.accessToken', env.WA_ACCESS_TOKEN);
    add('whatsapp.cloud.appSecret', env.WA_APP_SECRET);
    add('whatsapp.cloud.verifyToken', env.WA_VERIFY_TOKEN);
    add('whatsapp.cloud.graphVersion', env.WA_GRAPH_VERSION);
  }
  return out;
}

/** Aplica las variables de entorno sobre `value` y devuelve las rutas que tomaron su valor del entorno. */
function applyEnv(key: SettingsKey, value: Obj, configured: boolean): string[] {
  const applied: string[] = [];
  // El proveedor va primero: de él dependen las demás condiciones.
  for (const fb of envFallbacks(key)) {
    const current = getPath(value, fb.path);
    const empty = current === '' || current === undefined;
    if ((empty || fb.override) && (fb.when ? fb.when(value, configured) : true)) {
      if (current !== fb.value || empty) applied.push(fb.path);
      setPath(value, fb.path, fb.value);
    }
  }
  return applied;
}

/**
 * Formato antiguo de la sección de IA: una sola `apiKey`. Se mueve a `apiKeys[proveedor]`
 * para que al cambiar de proveedor no se use una clave de otro servicio.
 */
function migrateAi(raw: Obj): Obj {
  const provider = (AI_PROVIDERS as readonly string[]).includes(String(raw.provider)) ? String(raw.provider) : 'openai';
  const keys = { ...((raw.apiKeys ?? {}) as Obj) };
  if (typeof raw.apiKey === 'string' && raw.apiKey && !keys[provider]) keys[provider] = raw.apiKey;
  const t = (raw.transcription ?? {}) as Obj;
  if (typeof t.apiKey === 'string' && t.apiKey && (TRANSCRIPTION_PROVIDERS as readonly string[]).includes(String(t.provider)) && !keys[String(t.provider)]) {
    keys[String(t.provider)] = t.apiKey;
    raw.transcription = { ...t, apiKey: '' };
  }
  return { ...raw, apiKey: '', apiKeys: keys };
}

class SettingsStore extends EventEmitter {
  private cache = new Map<SettingsKey, unknown>();

  /** Valor almacenado (con secretos cifrados), validado y con valores por defecto. */
  private readStored<K extends SettingsKey>(key: K): SettingsMap[K] {
    const row = get<{ value: string }>('SELECT value FROM settings WHERE key = ?', key);
    let parsed = row ? (JSON.parse(row.value) as unknown) : {};
    if (key === 'ai' && parsed && typeof parsed === 'object') parsed = migrateAi(parsed as Obj);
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
    applyEnv(key, value, this.isConfigured(key));
    if (key === 'ai') value.apiKey = getPath(value, `apiKeys.${String(value.provider)}`) ?? '';
    const final = settingsSchemas[key].parse(value) as SettingsMap[K];
    this.cache.set(key, final);
    return final;
  }

  /** Versión para el panel: secretos ocultos e indicación de qué viene de variables de entorno. */
  forAdmin<K extends SettingsKey>(key: K, opts: { showEffective?: boolean } = {}): { value: SettingsMap[K]; envManaged: string[] } {
    const stored = clone(this.readStored(key)) as unknown as Obj;
    // Se aplica el entorno sobre una copia solo para saber qué campos vienen de él; el
    // proveedor y el modo sí se muestran con el valor efectivo para no guardar otro sin querer.
    const effective = clone(stored);
    const envManaged = applyEnv(key, effective, this.isConfigured(key));
    for (const path of opts.showEffective === false ? [] : envManaged) {
      if (path === 'provider' || path === 'whatsapp.mode') setPath(stored, path, getPath(effective, path));
    }
    if (key === 'ai') stored.apiKey = getPath(stored, `apiKeys.${String(stored.provider)}`) ?? '';
    for (const path of SECRET_PATHS[key]) {
      const v = getPath(stored, path);
      setPath(stored, path, v ? SECRET_PLACEHOLDER : '');
    }
    return { value: stored as unknown as SettingsMap[K], envManaged };
  }

  /** Guarda la configuración validada. Los secretos con el marcador conservan su valor previo. */
  set<K extends SettingsKey>(key: K, input: unknown): SettingsMap[K] {
    const previous = this.readStored(key) as unknown as Obj;
    const data = clone((input ?? {}) as Obj);
    if (key === 'ai') {
      // `apiKey` (formato antiguo o la clave escrita para el proveedor elegido) va a `apiKeys`.
      const provider = (AI_PROVIDERS as readonly string[]).includes(String(data.provider)) ? String(data.provider) : String(previous.provider);
      if (typeof data.apiKey === 'string' && data.apiKey && data.apiKey !== SECRET_PLACEHOLDER) setPath(data, `apiKeys.${provider}`, data.apiKey);
      for (const p of AI_PROVIDERS) {
        // Una clave que no viene en el formulario se conserva.
        if (getPath(data, `apiKeys.${p}`) === undefined) setPath(data, `apiKeys.${p}`, SECRET_PLACEHOLDER);
      }
      data.apiKey = '';
    }
    for (const path of SECRET_PATHS[key]) {
      const v = getPath(data, path);
      if (v === SECRET_PLACEHOLDER) setPath(data, path, getPath(previous, path) ?? '');
    }
    if (key === 'ai') Object.assign(data, migrateAi(data));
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
    const channels = this.forAdmin('channels', { showEffective: false }).value;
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
