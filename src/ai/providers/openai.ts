import { randomUUID } from 'node:crypto';
import { HttpError, fetchJson, withRetry } from '../../lib/retry.js';
import type { AgentMessage, ChatRequest, ChatResponse, LlmProvider, ToolCall, Transcriber } from '../types.js';

interface OpenAiToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}

interface OpenAiResponse {
  model?: string;
  choices: { message: { content: string | null; tool_calls?: OpenAiToolCall[] } }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number };
}

export function toOpenAiMessages(system: string, messages: AgentMessage[]): unknown[] {
  const out: unknown[] = [{ role: 'system', content: system }];
  for (const m of messages) {
    if (m.role === 'user') {
      if (m.images?.length) {
        out.push({
          role: 'user',
          content: [
            { type: 'text', text: m.text || '(imagen)' },
            ...m.images.map((img) => ({ type: 'image_url', image_url: { url: `data:${img.mimeType};base64,${img.data}` } })),
          ],
        });
      } else {
        out.push({ role: 'user', content: m.text });
      }
    } else if (m.role === 'assistant') {
      out.push({
        role: 'assistant',
        content: m.text || null,
        ...(m.toolCalls?.length
          ? { tool_calls: m.toolCalls.map((c) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.args) } })) }
          : {}),
      });
    } else {
      for (const r of m.results) out.push({ role: 'tool', tool_call_id: r.callId, content: r.content });
    }
  }
  return out;
}

function parseArgs(raw: string): Record<string, unknown> {
  try {
    const v = JSON.parse(raw || '{}') as unknown;
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export interface OpenAiCompatibleOptions {
  id: string;
  apiKey: string;
  model: string;
  baseUrl: string;
  /** OpenAI usa max_completion_tokens; la mayoría de compatibles usan max_tokens. */
  tokenParam: 'max_tokens' | 'max_completion_tokens';
  extraHeaders?: Record<string, string>;
}

export class OpenAiCompatibleProvider implements LlmProvider {
  readonly id: string;
  readonly model: string;
  private omitTemperature = false;

  constructor(private readonly opts: OpenAiCompatibleOptions) {
    this.id = opts.id;
    this.model = opts.model;
  }

  async chat(req: ChatRequest): Promise<ChatResponse> {
    const model = req.model || this.model;
    const body: Record<string, unknown> = {
      model,
      messages: toOpenAiMessages(req.system, req.messages),
      [this.opts.tokenParam]: req.maxTokens ?? 800,
    };
    if (!this.omitTemperature && req.temperature !== undefined) body.temperature = req.temperature;
    if (req.tools?.length) {
      body.tools = req.tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } }));
    }

    const send = () =>
      withRetry(() =>
        fetchJson<OpenAiResponse>(`${this.opts.baseUrl.replace(/\/$/, '')}/chat/completions`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(this.opts.apiKey ? { Authorization: `Bearer ${this.opts.apiKey}` } : {}),
            ...this.opts.extraHeaders,
          },
          body: JSON.stringify(body),
        }),
      );

    let data: OpenAiResponse;
    try {
      data = await send();
    } catch (err) {
      // Algunos modelos (razonamiento) no aceptan temperature: se reintenta sin ella.
      if (err instanceof HttpError && err.status === 400 && /temperature/i.test(err.body ?? '') && 'temperature' in body) {
        this.omitTemperature = true;
        delete body.temperature;
        data = await send();
      } else throw err;
    }

    const msg = data.choices?.[0]?.message;
    const toolCalls: ToolCall[] = (msg?.tool_calls ?? []).map((c) => ({
      id: c.id || randomUUID(),
      name: c.function.name,
      args: parseArgs(c.function.arguments),
    }));
    return {
      text: (msg?.content ?? '').trim(),
      toolCalls,
      usage: { input: data.usage?.prompt_tokens ?? 0, output: data.usage?.completion_tokens ?? 0 },
      model: data.model ?? model,
    };
  }
}

/** Transcripción de audio con el endpoint /audio/transcriptions (OpenAI, Groq…). */
export class OpenAiTranscriber implements Transcriber {
  constructor(
    readonly id: string,
    private readonly apiKey: string,
    private readonly model: string,
    private readonly baseUrl: string,
  ) {}

  async transcribe(audio: Buffer, mimeType: string): Promise<string> {
    const ext = mimeType.includes('mpeg') ? 'mp3' : mimeType.includes('mp4') ? 'm4a' : mimeType.includes('wav') ? 'wav' : mimeType.includes('webm') ? 'webm' : 'ogg';
    return withRetry(async () => {
      const form = new FormData();
      form.append('file', new Blob([new Uint8Array(audio)], { type: mimeType.split(';')[0] || 'audio/ogg' }), `audio.${ext}`);
      form.append('model', this.model);
      const data = await fetchJson<{ text?: string }>(`${this.baseUrl.replace(/\/$/, '')}/audio/transcriptions`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${this.apiKey}` },
        body: form,
        timeoutMs: 120_000,
      });
      return (data.text ?? '').trim();
    });
  }
}
