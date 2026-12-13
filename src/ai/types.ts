/**
 * Encabezado que separa, al final del prompt de sistema, lo que cambia en cada mensaje
 * (fecha, nombre del cliente). Todo lo anterior es estable y los proveedores lo pueden
 * guardar en caché: por eso lo variable va al final y no al principio.
 */
export const SYSTEM_VOLATILE_MARKER = '## Contexto de esta conversación';

export interface ImagePart {
  mimeType: string;
  /** Contenido en base64 (sin prefijo data:). */
  data: string;
}

export interface ToolCall {
  id: string;
  name: string;
  args: Record<string, unknown>;
}

export interface ToolResult {
  callId: string;
  name: string;
  content: string;
}

export type AgentMessage =
  | { role: 'user'; text: string; images?: ImagePart[] }
  | { role: 'assistant'; text: string; toolCalls?: ToolCall[]; /** Datos crudos del proveedor (p. ej. firmas de Gemini). */ raw?: unknown }
  | { role: 'tool'; results: ToolResult[] };

export interface JsonSchema {
  type: 'object';
  properties: Record<string, { type: string; description?: string; enum?: string[]; items?: { type: string } }>;
  required?: string[];
}

export interface ToolDefinition {
  name: string;
  description: string;
  parameters: JsonSchema;
}

export interface ChatRequest {
  system: string;
  messages: AgentMessage[];
  tools?: ToolDefinition[];
  temperature?: number;
  maxTokens?: number;
  /** Para usar otro modelo en esta llamada (p. ej. el clasificador). */
  model?: string;
}

export interface ChatResponse {
  text: string;
  toolCalls: ToolCall[];
  raw?: unknown;
  usage: { input: number; output: number };
  model: string;
}

export interface LlmProvider {
  readonly id: string;
  readonly model: string;
  chat(req: ChatRequest): Promise<ChatResponse>;
}

export interface Transcriber {
  readonly id: string;
  transcribe(audio: Buffer, mimeType: string): Promise<string>;
}

export class AiConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AiConfigError';
  }
}
