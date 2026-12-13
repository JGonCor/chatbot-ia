import { HttpError, fetchJson, withRetry } from '../../lib/retry.js';
import { SYSTEM_VOLATILE_MARKER, type AgentMessage, type ChatRequest, type ChatResponse, type LlmProvider, type ToolCall } from '../types.js';

type Block = Record<string, unknown>;

interface AnthropicResponse {
  model?: string;
  stop_reason?: string;
  content: Block[];
  usage?: { input_tokens?: number; output_tokens?: number };
}

/** Lo que se guarda en `raw` para devolver la respuesta tal cual en el siguiente paso del agente. */
interface AnthropicRaw {
  anthropicContent: Block[];
}

const isAnthropicRaw = (raw: unknown): raw is AnthropicRaw =>
  typeof raw === 'object' && raw !== null && Array.isArray((raw as AnthropicRaw).anthropicContent);

/**
 * Modelos que rechazan `temperature` / `top_p` / `top_k` con un error 400:
 * Claude Opus 4.7 y 4.8, toda la generación 5 (Haiku, Sonnet, Opus) y Fable / Mythos.
 */
export function rejectsSampling(model: string): boolean {
  return /claude-opus-4-[78]|claude-(haiku|sonnet|opus)-5|claude-(fable|mythos)/i.test(model);
}

/**
 * Modelos que razonan por defecto (adaptive thinking). Ese razonamiento cuenta dentro de
 * `max_tokens`, así que necesitan margen extra; se les pide además esfuerzo bajo, suficiente
 * para atención al cliente y más económico.
 */
export function thinksByDefault(model: string): boolean {
  return /claude-(haiku|sonnet|opus)-5|claude-(fable|mythos)/i.test(model);
}

/** Margen para el razonamiento: solo se cobra lo que el modelo genera, no el tope. */
export const THINKING_HEADROOM_TOKENS = 3072;

export function toAnthropicMessages(messages: AgentMessage[]): { role: 'user' | 'assistant'; content: Block[] }[] {
  const out: { role: 'user' | 'assistant'; content: Block[] }[] = [];
  const push = (role: 'user' | 'assistant', blocks: Block[]) => {
    if (blocks.length === 0) return;
    const last = out[out.length - 1];
    if (last && last.role === role) last.content.push(...blocks);
    else out.push({ role, content: blocks });
  };
  for (const m of messages) {
    if (m.role === 'user') {
      const blocks: Block[] = [];
      for (const img of m.images ?? []) {
        blocks.push({ type: 'image', source: { type: 'base64', media_type: img.mimeType, data: img.data } });
      }
      blocks.push({ type: 'text', text: m.text || '(imagen)' });
      push('user', blocks);
    } else if (m.role === 'assistant') {
      // Dentro de un mismo turno del agente se devuelve la respuesta exactamente como llegó:
      // los bloques de razonamiento (thinking) deben volver sin cambios junto a los resultados
      // de las herramientas.
      if (isAnthropicRaw(m.raw)) {
        push('assistant', m.raw.anthropicContent.map((b) => ({ ...b })));
        continue;
      }
      const blocks: Block[] = [];
      if (m.text) blocks.push({ type: 'text', text: m.text });
      for (const c of m.toolCalls ?? []) blocks.push({ type: 'tool_use', id: c.id, name: c.name, input: c.args });
      push('assistant', blocks);
    } else {
      push(
        'user',
        m.results.map((r) => ({ type: 'tool_result', tool_use_id: r.callId, content: r.content })),
      );
    }
  }
  return out;
}

/**
 * Divide el prompt de sistema en una parte estable (se guarda en caché y sirve para todas las
 * conversaciones) y la parte que cambia en cada mensaje (fecha, nombre del cliente).
 */
export function toAnthropicSystem(system: string): Block[] {
  const at = system.indexOf(SYSTEM_VOLATILE_MARKER);
  const stable = (at === -1 ? system : system.slice(0, at)).trim();
  const volatile = at === -1 ? '' : system.slice(at).trim();
  const blocks: Block[] = [];
  if (stable) blocks.push({ type: 'text', text: stable, cache_control: { type: 'ephemeral' } });
  if (volatile) blocks.push({ type: 'text', text: volatile });
  return blocks;
}

/** Parámetros opcionales que se retiran (y no se vuelven a enviar) si la API o un proxy los rechaza. */
const OPTIONAL_PARAMS = ['temperature', 'output_config', 'cache_control'] as const;
type OptionalParam = (typeof OPTIONAL_PARAMS)[number];

const mentions = (param: OptionalParam, body: string) =>
  (param === 'temperature' ? /temperature|top_p|top_k|sampling/i : new RegExp(param, 'i')).test(body);

export class AnthropicProvider implements LlmProvider {
  readonly id = 'anthropic';
  private readonly unsupported = new Set<OptionalParam>();

  constructor(
    private readonly apiKey: string,
    readonly model: string,
    private readonly baseUrl = 'https://api.anthropic.com/v1',
  ) {}

  /** Arma el cuerpo de la petición (público para poder probarlo sin llamar a la API). */
  buildBody(req: ChatRequest): Record<string, unknown> {
    const model = req.model || this.model;
    const thinking = thinksByDefault(model);
    const caching = !this.unsupported.has('cache_control');
    const body: Record<string, unknown> = {
      model,
      system: caching ? toAnthropicSystem(req.system) : req.system,
      messages: toAnthropicMessages(req.messages),
      max_tokens: (req.maxTokens ?? 800) + (thinking ? THINKING_HEADROOM_TOKENS : 0),
    };
    // Caché automática del historial: los pasos siguientes del agente reutilizan lo ya enviado.
    if (caching) body.cache_control = { type: 'ephemeral' };
    if (req.temperature !== undefined && !rejectsSampling(model) && !this.unsupported.has('temperature')) {
      body.temperature = Math.min(req.temperature, 1);
    }
    if (thinking && !this.unsupported.has('output_config')) body.output_config = { effort: 'low' };
    if (req.tools?.length) {
      body.tools = req.tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters }));
    }
    return body;
  }

  async chat(req: ChatRequest): Promise<ChatResponse> {
    const send = (body: Record<string, unknown>) =>
      withRetry(() =>
        fetchJson<AnthropicResponse>(`${this.baseUrl.replace(/\/$/, '')}/messages`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-api-key': this.apiKey,
            'anthropic-version': '2023-06-01',
          },
          body: JSON.stringify(body),
        }),
      );

    let data: AnthropicResponse | undefined;
    for (let attempt = 0; !data; attempt++) {
      try {
        data = await send(this.buildBody(req));
      } catch (err) {
        // Un modelo o un proxy que no acepta un parámetro opcional: se retira y se reintenta.
        const rejected =
          err instanceof HttpError && err.status === 400
            ? OPTIONAL_PARAMS.find((p) => !this.unsupported.has(p) && mentions(p, err.body ?? ''))
            : undefined;
        if (!rejected || attempt >= OPTIONAL_PARAMS.length) throw err;
        this.unsupported.add(rejected);
      }
    }

    let text = '';
    const toolCalls: ToolCall[] = [];
    for (const block of data.content ?? []) {
      if (block.type === 'text' && typeof block.text === 'string') text += block.text;
      if (block.type === 'tool_use' && typeof block.id === 'string') {
        toolCalls.push({ id: block.id, name: String(block.name), args: (block.input as Record<string, unknown> | undefined) ?? {} });
      }
    }
    const raw: AnthropicRaw = { anthropicContent: data.content ?? [] };
    return {
      text: text.trim(),
      toolCalls,
      raw,
      usage: { input: data.usage?.input_tokens ?? 0, output: data.usage?.output_tokens ?? 0 },
      model: data.model ?? (req.model || this.model),
    };
  }
}
