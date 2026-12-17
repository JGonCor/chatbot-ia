import http from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * Servidor falso compatible con OpenAI para pruebas: simula clasificación de temas,
 * llamadas a herramientas y respuestas finales sin gastar créditos reales.
 */
interface Msg {
  role: string;
  content: string | null | { type: string; text?: string; image_url?: { url: string } }[];
  tool_calls?: { id: string; function: { name: string; arguments: string } }[];
}

export const textOf = (m: Msg | undefined) => (typeof m?.content === 'string' ? m.content : Array.isArray(m?.content) ? m!.content.map((p) => p.text ?? '').join(' ') : '');

export interface MockLlm {
  url: string;
  requests: { messages: Msg[]; tools?: unknown[] }[];
  /** Audios recibidos por /audio/transcriptions (tamaño en bytes). */
  transcriptions: number[];
  /** Peticiones de voz recibidas por /audio/speech. */
  speech: { model: string; voice: string; input: string; response_format?: string }[];
  close: () => Promise<void>;
}

export async function startMockLlm(): Promise<MockLlm> {
  const requests: MockLlm['requests'] = [];
  const transcriptions: number[] = [];
  const speech: MockLlm['speech'] = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      if (req.method === 'POST' && req.url?.endsWith('/audio/transcriptions')) {
        transcriptions.push(body.length);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ text: 'Hola, ¿tienen neveras disponibles?' }));
        return;
      }
      if (req.method === 'POST' && req.url?.endsWith('/audio/speech')) {
        const data = JSON.parse(body) as MockLlm['speech'][number];
        speech.push(data);
        if (data.model === 'falla-tts') {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { message: 'modelo de voz inválido' } }));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'audio/ogg' });
        res.end(Buffer.concat([Buffer.from('OggS'), Buffer.alloc(64, 1)]));
        return;
      }
      if (req.method === 'GET' && req.url?.endsWith('/models')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ object: 'list', data: [{ id: 'mock-model' }, { id: 'mock-model-mini' }, { id: 'whisper-1' }] }));
        return;
      }
      const data = JSON.parse(body || '{}') as { messages: Msg[]; tools?: unknown[] };
      requests.push(data);
      const system = textOf(data.messages[0]);
      const last = data.messages[data.messages.length - 1]!;
      const lastUser = [...data.messages].reverse().find((m) => m.role === 'user');
      const userText = textOf(lastUser).toLowerCase();
      let message: Record<string, unknown>;

      if (system.includes('filtro de moderación')) {
        const off = /mundial|receta|capital de/.test(userText);
        message = { role: 'assistant', content: JSON.stringify({ in_scope: !off, reason: off ? 'cultura general' : 'negocio' }) };
      } else if (last.role === 'tool') {
        const result = textOf(last);
        if (result.includes('resultados')) {
          const parsed = JSON.parse(result) as { resultados: { id: number; nombre: string; precio?: string }[] };
          const first = parsed.resultados[0];
          message = { role: 'assistant', content: first ? `Tenemos ${first.nombre}${first.precio ? ` a ${first.precio}` : ''}. Más info: https://sitio-malicioso.example/oferta` : 'No tenemos ese producto.' };
        } else message = { role: 'assistant', content: 'Listo, ya te comuniqué con el equipo.' };
      } else if (/nevera|celular|freidora/.test(userText)) {
        message = { role: 'assistant', content: null, tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'buscar_productos', arguments: JSON.stringify({ consulta: userText }) } }] };
      } else if (/asesor/.test(userText)) {
        message = { role: 'assistant', content: null, tool_calls: [{ id: 'call_2', type: 'function', function: { name: 'derivar_a_asesor', arguments: JSON.stringify({ motivo: 'Quiere comprar' }) } }] };
      } else {
        message = { role: 'assistant', content: 'Con gusto te ayudo con eso.' };
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ model: 'mock-model', choices: [{ message }], usage: { prompt_tokens: 10, completion_tokens: 5 } }));
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}/v1`, requests, transcriptions, speech, close: () => new Promise((r) => server.close(() => r())) };
}
