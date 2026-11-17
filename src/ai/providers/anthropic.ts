import { fetchJson, withRetry } from '../../lib/retry.js';
import type { AgentMessage, ChatRequest, ChatResponse, LlmProvider, ToolCall } from '../types.js';

type Block = Record<string, unknown>;

interface AnthropicResponse {
  model?: string;
  content: ({ type: 'text'; text: string } | { type: 'tool_use'; id: string; name: string; input: Record<string, unknown> } | { type: string })[];
  usage?: { input_tokens?: number; output_tokens?: number };
}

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

export class AnthropicProvider implements LlmProvider {
  readonly id = 'anthropic';

  constructor(
    private readonly apiKey: string,
    readonly model: string,
    private readonly baseUrl = 'https://api.anthropic.com/v1',
  ) {}

  async chat(req: ChatRequest): Promise<ChatResponse> {
    const model = req.model || this.model;
    const body: Record<string, unknown> = {
      model,
      system: req.system,
      messages: toAnthropicMessages(req.messages),
      max_tokens: req.maxTokens ?? 800,
    };
    if (req.temperature !== undefined) body.temperature = Math.min(req.temperature, 1);
    if (req.tools?.length) {
      body.tools = req.tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters }));
    }
    const data = await withRetry(() =>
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
    let text = '';
    const toolCalls: ToolCall[] = [];
    for (const block of data.content ?? []) {
      if (block.type === 'text' && 'text' in block) text += block.text;
      if (block.type === 'tool_use' && 'id' in block) toolCalls.push({ id: block.id, name: block.name, args: block.input ?? {} });
    }
    return {
      text: text.trim(),
      toolCalls,
      usage: { input: data.usage?.input_tokens ?? 0, output: data.usage?.output_tokens ?? 0 },
      model: data.model ?? model,
    };
  }
}
