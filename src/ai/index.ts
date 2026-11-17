import { run, now } from '../db/database.js';
import { settings } from '../settings/store.js';
import type { AiProviderId, AiSettings } from '../settings/schema.js';
import { AnthropicProvider } from './providers/anthropic.js';
import { GeminiProvider } from './providers/gemini.js';
import { OpenAiCompatibleProvider, OpenAiTranscriber } from './providers/openai.js';
import { AiConfigError, type ChatRequest, type ChatResponse, type LlmProvider, type Transcriber } from './types.js';

export interface ProviderInfo {
  id: AiProviderId;
  label: string;
  baseUrl: string;
  defaultModel: string;
  needsKey: boolean;
  keyUrl: string;
  modelExamples: string[];
}

/** Catálogo de proveedores soportados. Los modelos son sugerencias: se puede escribir cualquiera. */
export const PROVIDERS: Record<AiProviderId, ProviderInfo> = {
  openai: {
    id: 'openai',
    label: 'OpenAI (ChatGPT)',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4.1-mini',
    needsKey: true,
    keyUrl: 'https://platform.openai.com/api-keys',
    modelExamples: ['gpt-4.1-mini', 'gpt-4.1', 'gpt-4o-mini', 'gpt-4o'],
  },
  anthropic: {
    id: 'anthropic',
    label: 'Anthropic (Claude)',
    baseUrl: 'https://api.anthropic.com/v1',
    defaultModel: 'claude-haiku-5-5',
    needsKey: true,
    keyUrl: 'https://console.anthropic.com/settings/keys',
    modelExamples: ['claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5'],
  },
  gemini: {
    id: 'gemini',
    label: 'Google Gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    defaultModel: 'gemini-2.5-flash',
    needsKey: true,
    keyUrl: 'https://aistudio.google.com/apikey',
    modelExamples: ['gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-2.5-pro'],
  },
  openrouter: {
    id: 'openrouter',
    label: 'OpenRouter (cientos de modelos)',
    baseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'openai/gpt-4.1-mini',
    needsKey: true,
    keyUrl: 'https://openrouter.ai/keys',
    modelExamples: ['openai/gpt-4.1-mini', 'anthropic/claude-haiku-5-5', 'google/gemini-2.5-flash', 'meta-llama/llama-3.3-70b-instruct'],
  },
  groq: {
    id: 'groq',
    label: 'Groq (muy rápido)',
    baseUrl: 'https://api.groq.com/openai/v1',
    defaultModel: 'llama-3.3-70b-versatile',
    needsKey: true,
    keyUrl: 'https://console.groq.com/keys',
    modelExamples: ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant'],
  },
  deepseek: {
    id: 'deepseek',
    label: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-chat',
    needsKey: true,
    keyUrl: 'https://platform.deepseek.com/api_keys',
    modelExamples: ['deepseek-chat'],
  },
  mistral: {
    id: 'mistral',
    label: 'Mistral AI',
    baseUrl: 'https://api.mistral.ai/v1',
    defaultModel: 'mistral-small-latest',
    needsKey: true,
    keyUrl: 'https://console.mistral.ai/api-keys',
    modelExamples: ['mistral-small-latest', 'mistral-large-latest'],
  },
  xai: {
    id: 'xai',
    label: 'xAI (Grok)',
    baseUrl: 'https://api.x.ai/v1',
    defaultModel: 'grok-3-mini',
    needsKey: true,
    keyUrl: 'https://console.x.ai',
    modelExamples: ['grok-3-mini', 'grok-3'],
  },
  ollama: {
    id: 'ollama',
    label: 'Ollama (modelos locales)',
    baseUrl: 'http://localhost:11434/v1',
    defaultModel: 'llama3.1',
    needsKey: false,
    keyUrl: 'https://ollama.com',
    modelExamples: ['llama3.1', 'qwen2.5', 'mistral'],
  },
  openai_compatible: {
    id: 'openai_compatible',
    label: 'Otro compatible con OpenAI',
    baseUrl: '',
    defaultModel: '',
    needsKey: false,
    keyUrl: '',
    modelExamples: [],
  },
};

export function buildProvider(ai: AiSettings): LlmProvider {
  const info = PROVIDERS[ai.provider];
  const model = ai.model || info.defaultModel;
  const baseUrl = ai.baseUrl || info.baseUrl;
  if (info.needsKey && !ai.apiKey) throw new AiConfigError(`Falta la API key de ${info.label}. Configúrala en el panel → Inteligencia artificial.`);
  if (!model) throw new AiConfigError('Falta el nombre del modelo de IA.');
  if (!baseUrl) throw new AiConfigError('Falta la URL base del proveedor compatible con OpenAI.');

  switch (ai.provider) {
    case 'anthropic':
      return new AnthropicProvider(ai.apiKey, model, baseUrl);
    case 'gemini':
      return new GeminiProvider(ai.apiKey, model, baseUrl);
    default:
      return new OpenAiCompatibleProvider({
        id: ai.provider,
        apiKey: ai.apiKey,
        model,
        baseUrl,
        tokenParam: ai.provider === 'openai' ? 'max_completion_tokens' : 'max_tokens',
        extraHeaders: ai.provider === 'openrouter' ? { 'X-Title': 'Chatbot IA' } : undefined,
      });
  }
}

/** Elige el servicio de transcripción de audios según la configuración. */
export function buildTranscriber(ai: AiSettings): Transcriber | null {
  const t = ai.transcription;
  if (t.provider === 'none') return null;
  if (t.provider === 'openai') {
    const key = t.apiKey || (ai.provider === 'openai' ? ai.apiKey : '');
    return key ? new OpenAiTranscriber('openai', key, t.model || 'gpt-4o-mini-transcribe', PROVIDERS.openai.baseUrl) : null;
  }
  if (t.provider === 'groq') {
    const key = t.apiKey || (ai.provider === 'groq' ? ai.apiKey : '');
    return key ? new OpenAiTranscriber('groq', key, t.model || 'whisper-large-v3-turbo', PROVIDERS.groq.baseUrl) : null;
  }
  if (t.provider === 'gemini') {
    const key = t.apiKey || (ai.provider === 'gemini' ? ai.apiKey : '');
    return key ? new GeminiProvider(key, t.model || 'gemini-2.5-flash') : null;
  }
  // auto: usa el proveedor principal si sabe transcribir.
  if (!ai.apiKey) return null;
  if (ai.provider === 'openai') return new OpenAiTranscriber('openai', ai.apiKey, t.model || 'gpt-4o-mini-transcribe', ai.baseUrl || PROVIDERS.openai.baseUrl);
  if (ai.provider === 'groq') return new OpenAiTranscriber('groq', ai.apiKey, t.model || 'whisper-large-v3-turbo', PROVIDERS.groq.baseUrl);
  if (ai.provider === 'gemini') return new GeminiProvider(ai.apiKey, t.model || ai.model || PROVIDERS.gemini.defaultModel, ai.baseUrl || undefined);
  return null;
}

function recordUsage(provider: string, res: ChatResponse): void {
  run(
    `INSERT INTO ai_usage (day, provider, model, requests, input_tokens, output_tokens) VALUES (?, ?, ?, 1, ?, ?)
     ON CONFLICT(day, provider, model) DO UPDATE SET requests = requests + 1,
       input_tokens = input_tokens + excluded.input_tokens, output_tokens = output_tokens + excluded.output_tokens`,
    now().slice(0, 10),
    provider,
    res.model,
    res.usage.input,
    res.usage.output,
  );
}

let cached: { key: string; provider: LlmProvider } | null = null;

/** Proveedor activo (se reconstruye cuando cambia la configuración). */
export function getProvider(): LlmProvider {
  const ai = settings.get('ai');
  const key = JSON.stringify([ai.provider, ai.apiKey, ai.model, ai.baseUrl]);
  if (!cached || cached.key !== key) {
    const inner = buildProvider(ai);
    const tracked: LlmProvider = {
      id: inner.id,
      model: inner.model,
      chat: async (req: ChatRequest) => {
        const res = await inner.chat(req);
        recordUsage(inner.id, res);
        return res;
      },
    };
    cached = { key, provider: tracked };
  }
  return cached.provider;
}

export function getTranscriber(): Transcriber | null {
  return buildTranscriber(settings.get('ai'));
}

/** Prueba rápida de conexión con el proveedor (para el botón del panel). */
export async function testProvider(ai: AiSettings): Promise<{ ok: boolean; model?: string; reply?: string; error?: string; ms: number }> {
  const start = Date.now();
  try {
    const provider = buildProvider(ai);
    const res = await provider.chat({
      system: 'Eres una prueba de conexión.',
      messages: [{ role: 'user', text: 'Responde únicamente con la palabra: OK' }],
      maxTokens: 20,
      temperature: 0,
    });
    return { ok: true, model: res.model, reply: res.text, ms: Date.now() - start };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err), ms: Date.now() - start };
  }
}
