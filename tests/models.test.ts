import { describe, it, beforeEach } from 'node:test';
import { expect } from './expect.js';
import { clearModelCache, listModels, type ModelQuery } from '../src/ai/models.js';
import { resolveTranscription } from '../src/ai/index.js';
import { HttpError } from '../src/lib/retry.js';
import { aiSchema } from '../src/settings/schema.js';

/** fetchJson falso: responde según la URL y guarda las llamadas. */
function fakeFetch(routes: Record<string, unknown>, calls: { url: string; headers: Record<string, string> }[] = []) {
  return (async (url: string, init: { headers?: Record<string, string> } = {}) => {
    calls.push({ url, headers: init.headers ?? {} });
    const hit = Object.entries(routes).find(([k]) => url.includes(k));
    if (!hit) throw new HttpError('no encontrado', 404);
    if (hit[1] instanceof Error) throw hit[1];
    return hit[1];
  }) as never;
}

const q = (over: Partial<ModelQuery>): ModelQuery => ({ provider: 'openai', apiKey: 'k', baseUrl: 'https://api.example/v1', purpose: 'chat', fallback: ['sugerido'], ...over });

describe('lista de modelos por proveedor', () => {
  beforeEach(() => clearModelCache());

  it('OpenAI: solo modelos de chat, sin embeddings ni audio', async () => {
    const calls: { url: string; headers: Record<string, string> }[] = [];
    const r = await listModels(q({}), { fetcher: fakeFetch({ '/models': { data: [{ id: 'gpt-4.1-mini' }, { id: 'text-embedding-3-small' }, { id: 'whisper-1' }, { id: 'tts-1' }, { id: 'gpt-4o' }] } }, calls) });
    expect(r.source).toBe('api');
    expect(r.models.map((m) => m.id)).toEqual(['gpt-4.1-mini', 'gpt-4o']);
    expect(calls[0]!.headers.Authorization).toBe('Bearer k');
  });

  it('OpenAI: para transcribir solo whisper / transcribe', async () => {
    const r = await listModels(q({ purpose: 'transcription' }), { fetcher: fakeFetch({ '/models': { data: [{ id: 'gpt-4o' }, { id: 'whisper-1' }, { id: 'gpt-4o-mini-transcribe' }] } }) });
    expect(r.models.map((m) => m.id)).toEqual(['gpt-4o-mini-transcribe', 'whisper-1']);
  });

  it('Anthropic: nombre visible, imágenes según capabilities y sin retirados', async () => {
    const calls: { url: string; headers: Record<string, string> }[] = [];
    const r = await listModels(q({ provider: 'anthropic', baseUrl: 'https://api.anthropic.com/v1' }), {
      fetcher: fakeFetch(
        {
          '/models': {
            data: [
              { id: 'claude-haiku-5-5', display_name: 'Claude Haiku 5.5', lifecycle: 'active', capabilities: { image_input: { supported: true } } },
              { id: 'claude-viejo', display_name: 'Viejo', lifecycle: 'retired' },
            ],
            has_more: false,
          },
        },
        calls,
      ),
    });
    expect(r.models).toEqual([{ id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5', vision: true, tools: true }]);
    expect(calls[0]!.headers['x-api-key']).toBe('k');
  });

  it('Gemini: solo los que generan contenido y sin el prefijo models/', async () => {
    const r = await listModels(q({ provider: 'gemini' }), {
      fetcher: fakeFetch({
        '/models': {
          models: [
            { name: 'models/gemini-2.5-flash', displayName: 'Gemini 2.5 Flash', supportedGenerationMethods: ['generateContent', 'countTokens'] },
            { name: 'models/text-embedding-004', supportedGenerationMethods: ['embedContent'] },
          ],
        },
      }),
    });
    expect(r.models.map((m) => m.id)).toEqual(['gemini-2.5-flash']);
  });

  it('OpenRouter: primero los que admiten herramientas y sin clave', async () => {
    const r = await listModels(q({ provider: 'openrouter', apiKey: '' }), {
      fetcher: fakeFetch({
        '/models': {
          data: [
            { id: 'a/sin-tools', name: 'Sin tools', supported_parameters: ['temperature'], architecture: { input_modalities: ['text'] } },
            { id: 'b/con-tools', name: 'Con tools', supported_parameters: ['tools'], architecture: { input_modalities: ['text', 'image'] } },
          ],
        },
      }),
    });
    expect(r.models[0]).toEqual({ id: 'b/con-tools', label: 'Con tools', vision: true, tools: true });
    expect(r.models[1]!.label).toContain('sin herramientas');
  });

  it('Mistral: usa capabilities y quita duplicados', async () => {
    const r = await listModels(q({ provider: 'mistral' }), {
      fetcher: fakeFetch({
        '/models': {
          data: [
            { id: 'mistral-small-latest', capabilities: { completion_chat: true, vision: true, function_calling: true } },
            { id: 'mistral-small-latest', capabilities: { completion_chat: true } },
            { id: 'mistral-embed', capabilities: { embedding: true } },
          ],
        },
      }),
    });
    expect(r.models).toEqual([{ id: 'mistral-small-latest', label: 'mistral-small-latest', vision: true, tools: true }]);
  });

  it('si la API rechaza la clave usa las sugerencias y explica el motivo', async () => {
    const r = await listModels(q({}), { fetcher: fakeFetch({ '/models': new HttpError('no', 401) }) });
    expect(r.source).toBe('fallback');
    expect(r.models.map((m) => m.id)).toEqual(['sugerido']);
    expect(r.error!).toContain('clave');
  });

  it('sin clave no llama a la API', async () => {
    const calls: { url: string; headers: Record<string, string> }[] = [];
    const r = await listModels(q({ apiKey: '' }), { fetcher: fakeFetch({}, calls) });
    expect(r.source).toBe('fallback');
    expect(calls).toHaveLength(0);
  });

  it('guarda la lista en caché hasta que se pide actualizar', async () => {
    const calls: { url: string; headers: Record<string, string> }[] = [];
    const fetcher = fakeFetch({ '/models': { data: [{ id: 'gpt-4o' }] } }, calls);
    await listModels(q({}), { fetcher });
    await listModels(q({}), { fetcher });
    expect(calls).toHaveLength(1);
    await listModels(q({}), { fetcher, refresh: true });
    expect(calls).toHaveLength(2);
  });
});

describe('transcripción coherente con el proveedor', () => {
  it('Automático con Claude no transcribe', () => {
    const ai = aiSchema.parse({ provider: 'anthropic', apiKey: 'k', apiKeys: { anthropic: 'k' } });
    expect(resolveTranscription(ai)).toBeNull();
  });
  it('Groq elegido usa la clave guardada de Groq, no la del principal', () => {
    const ai = aiSchema.parse({ provider: 'anthropic', apiKey: 'k-claude', apiKeys: { anthropic: 'k-claude', groq: 'k-groq' }, transcription: { provider: 'groq' } });
    expect(resolveTranscription(ai)).toMatchObject({ provider: 'groq', apiKey: 'k-groq', model: 'whisper-large-v3-turbo' });
  });
  it('Automático con OpenAI usa su clave y su modelo por defecto', () => {
    const ai = aiSchema.parse({ provider: 'openai', apiKey: 'k', apiKeys: { openai: 'k' } });
    expect(resolveTranscription(ai)).toMatchObject({ provider: 'openai', apiKey: 'k', model: 'gpt-4o-mini-transcribe' });
  });
});
