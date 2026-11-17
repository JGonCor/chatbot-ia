import { randomUUID } from 'node:crypto';
import { fetchJson, withRetry } from '../../lib/retry.js';
import type { AgentMessage, ChatRequest, ChatResponse, LlmProvider, ToolCall, Transcriber } from '../types.js';

type Part = Record<string, unknown>;

interface GeminiResponse {
  modelVersion?: string;
  candidates?: { content?: { parts?: Part[] } }[];
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
}

export function toGeminiContents(messages: AgentMessage[]): { role: 'user' | 'model'; parts: Part[] }[] {
  const out: { role: 'user' | 'model'; parts: Part[] }[] = [];
  const push = (role: 'user' | 'model', parts: Part[]) => {
    if (parts.length === 0) return;
    const last = out[out.length - 1];
    if (last && last.role === role) last.parts.push(...parts);
    else out.push({ role, parts });
  };
  for (const m of messages) {
    if (m.role === 'user') {
      push('user', [
        { text: m.text || '(imagen)' },
        ...(m.images ?? []).map((img) => ({ inlineData: { mimeType: img.mimeType, data: img.data } })),
      ]);
    } else if (m.role === 'assistant') {
      // Si tenemos las partes originales (con firmas de razonamiento) se devuelven tal cual.
      if (Array.isArray(m.raw)) {
        push('model', m.raw as Part[]);
      } else {
        const parts: Part[] = [];
        if (m.text) parts.push({ text: m.text });
        for (const c of m.toolCalls ?? []) parts.push({ functionCall: { name: c.name, args: c.args } });
        push('model', parts);
      }
    } else {
      push(
        'user',
        m.results.map((r) => ({ functionResponse: { name: r.name, response: { result: r.content } } })),
      );
    }
  }
  return out;
}

export class GeminiProvider implements LlmProvider, Transcriber {
  readonly id = 'gemini';

  constructor(
    private readonly apiKey: string,
    readonly model: string,
    private readonly baseUrl = 'https://generativelanguage.googleapis.com/v1beta',
  ) {}

  private async generate(model: string, body: unknown): Promise<GeminiResponse> {
    return withRetry(() =>
      fetchJson<GeminiResponse>(`${this.baseUrl.replace(/\/$/, '')}/models/${encodeURIComponent(model)}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': this.apiKey },
        body: JSON.stringify(body),
        timeoutMs: 120_000,
      }),
    );
  }

  async chat(req: ChatRequest): Promise<ChatResponse> {
    const model = req.model || this.model;
    const body: Record<string, unknown> = {
      systemInstruction: { parts: [{ text: req.system }] },
      contents: toGeminiContents(req.messages),
      generationConfig: {
        ...(req.temperature !== undefined ? { temperature: req.temperature } : {}),
        // Los modelos con razonamiento consumen tokens de salida pensando: se deja margen.
        maxOutputTokens: Math.max((req.maxTokens ?? 800) * 3, 2048),
      },
    };
    if (req.tools?.length) {
      body.tools = [{ functionDeclarations: req.tools.map((t) => ({ name: t.name, description: t.description, parameters: t.parameters })) }];
    }
    const data = await this.generate(model, body);
    const parts = data.candidates?.[0]?.content?.parts ?? [];
    let text = '';
    const toolCalls: ToolCall[] = [];
    for (const p of parts) {
      if (typeof p.text === 'string' && !p.thought) text += p.text;
      const fc = p.functionCall as { name: string; args?: Record<string, unknown>; id?: string } | undefined;
      if (fc) toolCalls.push({ id: fc.id || randomUUID(), name: fc.name, args: fc.args ?? {} });
    }
    return {
      text: text.trim(),
      toolCalls,
      raw: parts,
      usage: { input: data.usageMetadata?.promptTokenCount ?? 0, output: data.usageMetadata?.candidatesTokenCount ?? 0 },
      model: data.modelVersion ?? model,
    };
  }

  async transcribe(audio: Buffer, mimeType: string): Promise<string> {
    const data = await this.generate(this.model, {
      contents: [
        {
          role: 'user',
          parts: [
            { text: 'Transcribe literalmente este audio en su idioma original. Responde solo con la transcripción, sin comentarios.' },
            { inlineData: { mimeType: mimeType.split(';')[0] || 'audio/ogg', data: audio.toString('base64') } },
          ],
        },
      ],
      generationConfig: { temperature: 0 },
    });
    return (data.candidates?.[0]?.content?.parts ?? [])
      .filter((p) => typeof p.text === 'string' && !p.thought)
      .map((p) => p.text as string)
      .join('')
      .trim();
  }
}
