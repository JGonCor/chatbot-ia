import { createHash } from 'node:crypto';
import { fetchJson } from '../lib/retry.js';
import type { AiProviderId } from '../settings/schema.js';

/**
 * Lista de modelos disponibles en la cuenta de cada proveedor, consultada con la API key.
 * Si la consulta falla se devuelven las sugerencias fijas, para que el panel nunca quede vacío.
 */

export type ModelPurpose = 'chat' | 'transcription';

export interface ModelInfo {
  id: string;
  label: string;
  /** true / false si la API lo informa; undefined si no se sabe. */
  vision?: boolean;
  /** Si admite herramientas (el bot las usa para buscar en el catálogo). */
  tools?: boolean;
}

export interface ModelList {
  source: 'api' | 'fallback';
  models: ModelInfo[];
  /** Motivo por el que se usaron las sugerencias fijas. */
  error?: string;
  fetchedAt: string;
}

export interface ModelQuery {
  provider: AiProviderId;
  apiKey: string;
  baseUrl: string;
  purpose: ModelPurpose;
  /** Sugerencias para usar si la API no responde. */
  fallback: string[];
}

type Fetcher = typeof fetchJson;

const TTL_MS = 60 * 60_000;
const TOTAL_TIMEOUT_MS = 25_000;
const cache = new Map<string, { at: number; value: ModelList }>();

/** Borra la caché (para pruebas o al pulsar "Actualizar lista"). */
export function clearModelCache(): void {
  cache.clear();
}

const trimSlash = (url: string) => url.replace(/\/+$/, '');
const byId = (a: ModelInfo, b: ModelInfo) => a.id.localeCompare(b.id);
const isTranscriptionId = (id: string) => /whisper|transcribe/i.test(id);
/** Modelos de las APIs compatibles con OpenAI que no sirven para conversar. */
const NOT_CHAT = /embed|tts|dall-?e|image|moderation|realtime|audio|search|davinci|babbage|sora|computer-use|guard|rerank|ocr/i;

function filterPurpose(models: ModelInfo[], purpose: ModelPurpose): ModelInfo[] {
  return purpose === 'transcription' ? models.filter((m) => isTranscriptionId(m.id)) : models.filter((m) => !isTranscriptionId(m.id) && !NOT_CHAT.test(m.id));
}

async function openAiStyle(q: ModelQuery, fetcher: Fetcher): Promise<ModelInfo[]> {
  const data = await fetcher<{ data?: { id: string }[] }>(`${trimSlash(q.baseUrl)}/models`, {
    headers: q.apiKey ? { Authorization: `Bearer ${q.apiKey}` } : {},
    timeoutMs: 15_000,
  });
  const models = (data.data ?? []).filter((m) => typeof m?.id === 'string').map((m) => ({ id: m.id, label: m.id }));
  return filterPurpose(models, q.purpose).sort(byId);
}

async function mistral(q: ModelQuery, fetcher: Fetcher): Promise<ModelInfo[]> {
  const data = await fetcher<{ data?: { id: string; name?: string; capabilities?: Record<string, boolean>; deprecation?: string | null }[] }>(
    `${trimSlash(q.baseUrl)}/models`,
    { headers: { Authorization: `Bearer ${q.apiKey}` }, timeoutMs: 15_000 },
  );
  const seen = new Set<string>();
  const out: ModelInfo[] = [];
  for (const m of data.data ?? []) {
    const caps = m.capabilities ?? {};
    const ok = q.purpose === 'transcription' ? caps.audio_transcription : caps.completion_chat;
    if (!ok || seen.has(m.id)) continue;
    seen.add(m.id);
    out.push({ id: m.id, label: m.id, vision: !!caps.vision, tools: !!caps.function_calling });
  }
  return out.sort(byId);
}

async function anthropic(q: ModelQuery, fetcher: Fetcher): Promise<ModelInfo[]> {
  if (q.purpose === 'transcription') return [];
  const out: ModelInfo[] = [];
  let after: string | null = null;
  for (let page = 0; page < 5; page++) {
    const url = new URL(`${trimSlash(q.baseUrl)}/models`);
    url.searchParams.set('limit', '1000');
    if (after) url.searchParams.set('after_id', after);
    const data: { data?: { id: string; display_name?: string; lifecycle?: string; capabilities?: Record<string, { supported?: boolean }> | null }[]; has_more?: boolean; last_id?: string | null } =
      await fetcher(url.toString(), { headers: { 'x-api-key': q.apiKey, 'anthropic-version': '2023-06-01' }, timeoutMs: 15_000 });
    for (const m of data.data ?? []) {
      if (m.lifecycle === 'retired') continue;
      const image = m.capabilities?.image_input?.supported;
      const label = `${m.display_name ?? m.id}${m.lifecycle === 'deprecated' ? ' (en retiro)' : ''}`;
      out.push({ id: m.id, label, vision: typeof image === 'boolean' ? image : undefined, tools: true });
    }
    if (!data.has_more || !data.last_id) break;
    after = data.last_id;
  }
  // La API ya los devuelve del más reciente al más antiguo: se conserva ese orden.
  return out;
}

async function gemini(q: ModelQuery, fetcher: Fetcher): Promise<ModelInfo[]> {
  const out: ModelInfo[] = [];
  let token = '';
  for (let page = 0; page < 5; page++) {
    const url = new URL(`${trimSlash(q.baseUrl)}/models`);
    url.searchParams.set('pageSize', '1000');
    if (token) url.searchParams.set('pageToken', token);
    const data: { models?: { name: string; displayName?: string; supportedGenerationMethods?: string[] }[]; nextPageToken?: string } = await fetcher(url.toString(), {
      headers: { 'x-goog-api-key': q.apiKey },
      timeoutMs: 15_000,
    });
    for (const m of data.models ?? []) {
      if (!m.supportedGenerationMethods?.includes('generateContent')) continue;
      const id = m.name.replace(/^models\//, '');
      if (/tts|image|embedding|aqa|robotics|computer-use/i.test(id)) continue;
      out.push({ id, label: m.displayName && m.displayName !== id ? `${m.displayName} (${id})` : id, vision: true, tools: true });
    }
    if (!data.nextPageToken) break;
    token = data.nextPageToken;
  }
  // Gemini transcribe con los mismos modelos con los que conversa.
  return out.sort(byId);
}

async function openrouter(q: ModelQuery, fetcher: Fetcher): Promise<ModelInfo[]> {
  if (q.purpose === 'transcription') return [];
  const url = new URL(`${trimSlash(q.baseUrl)}/models`);
  url.searchParams.set('output_modalities', 'text');
  const data = await fetcher<{ data?: { id: string; name?: string; architecture?: { input_modalities?: string[] }; supported_parameters?: string[] }[] }>(url.toString(), {
    headers: q.apiKey ? { Authorization: `Bearer ${q.apiKey}` } : {},
    timeoutMs: 20_000,
  });
  const out = (data.data ?? []).map((m) => {
    const tools = Array.isArray(m.supported_parameters) ? m.supported_parameters.includes('tools') : undefined;
    return {
      id: m.id,
      label: `${m.name ?? m.id}${tools === false ? ' (sin herramientas)' : ''}`,
      vision: Array.isArray(m.architecture?.input_modalities) ? m.architecture!.input_modalities!.includes('image') : undefined,
      tools,
    };
  });
  // Primero los que admiten herramientas: sin ellas el bot no puede buscar en el catálogo.
  return out.sort((a, b) => Number(b.tools !== false) - Number(a.tools !== false) || a.id.localeCompare(b.id));
}

function fetchFor(provider: AiProviderId): (q: ModelQuery, f: Fetcher) => Promise<ModelInfo[]> {
  switch (provider) {
    case 'anthropic':
      return anthropic;
    case 'gemini':
      return gemini;
    case 'openrouter':
      return openrouter;
    case 'mistral':
      return mistral;
    default:
      return openAiStyle;
  }
}

/** Proveedores cuya lista de modelos se puede consultar sin API key. */
const LISTS_WITHOUT_KEY: AiProviderId[] = ['openrouter', 'ollama', 'openai_compatible'];

const fallbackList = (q: ModelQuery, error: string): ModelList => ({
  source: 'fallback',
  models: q.fallback.map((id) => ({ id, label: id })),
  error,
  fetchedAt: new Date().toISOString(),
});

export async function listModels(q: ModelQuery, opts: { refresh?: boolean; fetcher?: Fetcher } = {}): Promise<ModelList> {
  if (!q.baseUrl) return fallbackList(q, 'Falta la URL base del servidor.');
  if (!q.apiKey && !LISTS_WITHOUT_KEY.includes(q.provider)) return fallbackList(q, 'Guarda o pega la API key para ver los modelos de tu cuenta.');
  const keyHash = createHash('sha256').update(q.apiKey).digest('hex').slice(0, 16);
  const cacheKey = [q.provider, trimSlash(q.baseUrl), keyHash, q.purpose].join('|');
  const hit = cache.get(cacheKey);
  if (!opts.refresh && hit && Date.now() - hit.at < TTL_MS) return hit.value;
  try {
    // Tope total: el panel nunca se queda esperando aunque la red no responda.
    let timer: NodeJS.Timeout | undefined;
    const models = await Promise.race([
      fetchFor(q.provider)(q, opts.fetcher ?? fetchJson),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('timeout')), TOTAL_TIMEOUT_MS);
      }),
    ]).finally(() => clearTimeout(timer));
    if (models.length === 0) return fallbackList(q, 'La API no devolvió modelos para este uso.');
    const value: ModelList = { source: 'api', models, fetchedAt: new Date().toISOString() };
    cache.set(cacheKey, { at: Date.now(), value });
    return value;
  } catch (err) {
    const status = (err as { status?: number }).status;
    const reason =
      status === 401 || status === 403
        ? 'La API rechazó la clave. Revisa que sea de este proveedor.'
        : err instanceof Error && /fetch failed|ECONNREFUSED|ENOTFOUND|timeout/i.test(err.message + String((err as { cause?: unknown }).cause ?? ''))
          ? 'No se pudo conectar con el proveedor.'
          : `No se pudo consultar la lista${status ? ` (HTTP ${status})` : ''}.`;
    return fallbackList(q, reason);
  }
}
