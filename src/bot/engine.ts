import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { getProvider, getTranscriber } from '../ai/index.js';
import { VOICE_MAX_CHARS, linksOf, resolveVoice, synthesizeVoiceNote } from '../ai/voice.js';
import { AiConfigError, type ImagePart } from '../ai/types.js';
import { catalog } from '../catalog/repository.js';
import { chatMediaDir } from '../catalog/images.js';
import { documentKind, documentOf, extractDocument } from '../lib/documents.js';
import { run } from '../db/database.js';
import {
  conversations,
  events,
  type ChannelId,
  type Conversation,
  type Message,
  type MessageType,
} from '../conversations/repository.js';
import { childLogger } from '../logger.js';
import { settings } from '../settings/store.js';
import { historyToAgentMessages, runAgent, type TraceEntry } from './agent.js';
import { allowedDomains, classifyTopic, isTrivialMessage, leaksSystemPrompt, limitLength, preCheck, sanitizeLinks } from './guardrails.js';
import { buildSystemPrompt } from './prompt.js';
import type { OutgoingItem, ToolContext } from './tools.js';

const log = childLogger('engine');

export interface IncomingMedia {
  buffer: Buffer;
  mimeType: string;
  filename?: string | null;
}

export interface IncomingMessage {
  channel: ChannelId;
  /** Identificador del contacto en el canal (teléfono en WhatsApp, id de visitante en la web). */
  externalId: string;
  name?: string | null;
  phone?: string | null;
  type: MessageType;
  text?: string | null;
  media?: IncomingMedia | null;
  externalMessageId?: string | null;
}

export interface ChannelHandler {
  /** Envía los elementos al cliente y devuelve el id externo de cada mensaje enviado. */
  deliver(conv: Conversation, items: OutgoingItem[]): Promise<(string | null)[]>;
  typing?(conv: Conversation): Promise<void>;
}

export interface ProcessResult {
  messages: Message[];
  trace: TraceEntry[];
}

const handlers = new Map<ChannelId, ChannelHandler>();
const batches = new Map<number, { timer: NodeJS.Timeout | null; items: { message: Message; media: IncomingMedia | null }[]; resolvers: ((r: ProcessResult) => void)[] }>();
const locks = new Map<number, Promise<unknown>>();

export function registerChannel(channel: ChannelId, handler: ChannelHandler): void {
  handlers.set(channel, handler);
}

/** IDs de mensajes que envió el bot (para distinguirlos de los que escribe un humano desde el teléfono). */
const botSentIds = new Set<string>();
export function wasSentByBot(externalId: string): boolean {
  return botSentIds.has(externalId);
}

const MEDIA_EXT: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'audio/ogg': '.ogg',
  'audio/mpeg': '.mp3',
  'audio/mp4': '.m4a',
  'audio/aac': '.aac',
  'audio/webm': '.webm',
  'video/mp4': '.mp4',
  'application/pdf': '.pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx',
  'text/plain': '.txt',
  'text/csv': '.csv',
};

/** Máximo de caracteres de un archivo que se pasan a la IA. */
export const DOCUMENT_MAX_CHARS = 12_000;

function saveIncomingMedia(media: IncomingMedia): string {
  const mime = media.mimeType.split(';')[0]!.trim();
  const ext = MEDIA_EXT[mime] ?? (path.extname(media.filename ?? '') || '.bin');
  const name = `${new Date().toISOString().slice(0, 10)}-${randomUUID()}${ext}`;
  fs.writeFileSync(path.join(chatMediaDir, name), media.buffer);
  return `/api/admin/media/chat/${name}`;
}

/** Guarda un mensaje del cliente y, si corresponde, programa la respuesta del bot. */
export async function receive(incoming: IncomingMessage, opts: { debounceMs?: number } = {}): Promise<ProcessResult> {
  if (incoming.externalMessageId && conversations.hasExternalMessage(incoming.externalMessageId)) {
    return { messages: [], trace: [{ step: 'duplicado' }] };
  }
  const conv = conversations.findOrCreate(incoming.channel, incoming.externalId, { name: incoming.name, phone: incoming.phone });
  const mediaUrl = incoming.media ? saveIncomingMedia(incoming.media) : null;
  const message = conversations.addMessage(conv.id, {
    direction: 'in',
    author: 'user',
    type: incoming.type,
    text: incoming.text ?? null,
    mediaUrl,
    externalId: incoming.externalMessageId ?? null,
  });

  if (!conversations.isBotActive(conv)) return { messages: [], trace: [{ step: 'bot en pausa: atiende un humano' }] };

  const debounceMs = opts.debounceMs ?? settings.get('bot').debounceMs;
  return new Promise<ProcessResult>((resolve) => {
    let batch = batches.get(conv.id);
    if (!batch) {
      batch = { timer: null, items: [], resolvers: [] };
      batches.set(conv.id, batch);
    }
    batch.items.push({ message, media: incoming.media ?? null });
    batch.resolvers.push(resolve);
    if (batch.timer) clearTimeout(batch.timer);
    const fire = () => {
      const current = batches.get(conv.id);
      batches.delete(conv.id);
      if (!current) return;
      const prev = locks.get(conv.id) ?? Promise.resolve();
      const next = prev
        .catch(() => undefined)
        .then(() => processBatch(conv.id, current.items))
        .then(
          (result) => {
            // Solo el último mensaje del lote recibe la respuesta; los anteriores quedan vacíos.
            current.resolvers.forEach((r, i) => r(i === current.resolvers.length - 1 ? result : { messages: [], trace: [] }));
          },
          (err: unknown) => {
            log.error({ err }, 'Error procesando lote');
            current.resolvers.forEach((r) => r({ messages: [], trace: [{ step: 'error', detail: String(err) }] }));
          },
        );
      locks.set(conv.id, next);
      void next.finally(() => {
        if (locks.get(conv.id) === next) locks.delete(conv.id);
      });
    };
    if (debounceMs > 0) batch.timer = setTimeout(fire, debounceMs);
    else fire();
  });
}

function lastBotMessage(convId: number): Message | undefined {
  const history = conversations.history(convId, 12);
  return [...history].reverse().find((m) => m.direction === 'out' && m.author === 'bot');
}

function quickRepliesOf(m: Message | undefined): string[] {
  if (!m?.meta) return [];
  try {
    const meta = JSON.parse(m.meta) as { quickReplies?: string[] };
    return Array.isArray(meta.quickReplies) ? meta.quickReplies : [];
  } catch {
    return [];
  }
}

async function processBatch(convId: number, items: { message: Message; media: IncomingMedia | null }[]): Promise<ProcessResult> {
  const trace: TraceEntry[] = [];
  const conv = conversations.get(convId);
  if (!conv) return { messages: [], trace };
  if (!conversations.isBotActive(conv)) return { messages: [], trace: [{ step: 'bot en pausa' }] };

  const bot = settings.get('bot');
  const business = settings.get('business');
  const guardrails = settings.get('guardrails');
  const ai = settings.get('ai');

  // --- Límites de uso por conversación ---
  if (conv.channel !== 'test') {
    const lastMinute = conversations.countIncomingSince(conv.id, new Date(Date.now() - 60_000).toISOString());
    const lastDay = conversations.countIncomingSince(conv.id, new Date(Date.now() - 86_400_000).toISOString());
    if (lastDay > guardrails.dailyMessageLimit) {
      trace.push({ step: 'límite diario alcanzado' });
      if (lastDay === guardrails.dailyMessageLimit + 1) {
        events.log('rate_limit', { kind: 'daily', count: lastDay }, conv.id);
        return { messages: await deliver(conv, [{ type: 'text', text: guardrails.rateLimitReply }]), trace };
      }
      return { messages: [], trace };
    }
    if (lastMinute > guardrails.rateLimitPerMinute) {
      events.log('rate_limit', { kind: 'minute', count: lastMinute }, conv.id);
      trace.push({ step: 'límite por minuto alcanzado' });
      return { messages: lastMinute === guardrails.rateLimitPerMinute + 1 ? await deliver(conv, [{ type: 'text', text: guardrails.rateLimitReply }]) : [], trace };
    }
  }

  const handler = handlers.get(conv.channel);
  void handler?.typing?.(conv).catch(() => undefined);

  // --- Notas de voz, imágenes y archivos ---
  const images: ImagePart[] = [];
  const texts: string[] = [];
  /** Lo que no se pudo entender, para responder con un mensaje claro. */
  const unread = { audio: false, image: false, video: false, document: false, other: false };
  let documents = 0;
  /** El cliente habló por nota de voz: se puede responder con voz. */
  let heardVoice = false;
  for (const { message, media } of items) {
    if (message.type === 'audio' && media) {
      const transcriber = bot.audioEnabled ? getTranscriber() : null;
      if (transcriber) {
        try {
          const transcript = await transcriber.transcribe(media.buffer, media.mimeType);
          if (transcript) {
            run('UPDATE messages SET text = ? WHERE id = ?', `[Nota de voz] ${transcript}`, message.id);
            texts.push(transcript);
            trace.push({ step: 'audio transcrito', detail: transcript });
            heardVoice = true;
            continue;
          }
        } catch (err) {
          log.warn({ err }, 'No se pudo transcribir el audio');
        }
      }
      unread.audio = true;
      continue;
    }
    // Una foto enviada "como documento" se trata como imagen.
    const isImage = media && /^image\/(jpeg|png|webp|gif)/.test(media.mimeType) && (message.type === 'image' || message.type === 'document');
    if (isImage) {
      if (bot.imagesEnabled && ai.vision && media.buffer.length < 5_000_000) {
        images.push({ mimeType: media.mimeType.split(';')[0]!, data: media.buffer.toString('base64') });
        trace.push({ step: 'imagen recibida' });
      } else unread.image = true;
      if (message.text) texts.push(message.text);
      continue;
    }
    if (message.type === 'document') {
      const name = media?.filename || 'archivo';
      const readable = media && bot.documentsEnabled && media.buffer.length <= 20 * 1024 * 1024 && documentKind(media.mimeType, media.filename);
      if (readable) {
        try {
          const doc = await extractDocument(media.buffer, media.mimeType, media.filename, DOCUMENT_MAX_CHARS);
          if (doc) {
            const meta = { document: { name, kind: doc.kind, pages: doc.pages ?? null, truncated: doc.truncated, text: doc.text } };
            run('UPDATE messages SET meta = ? WHERE id = ?', JSON.stringify(meta), message.id);
            message.meta = JSON.stringify(meta);
            documents++;
            trace.push({ step: 'archivo leído', detail: { nombre: name, tipo: doc.kind, paginas: doc.pages, caracteres: doc.text.length, recortado: doc.truncated } });
            texts.push(message.text ? `${message.text}\n[Archivo «${name}»]` : `[El cliente envió el archivo «${name}»]`);
            continue;
          }
        } catch (err) {
          log.warn({ err, name }, 'No se pudo leer el archivo');
        }
      }
      unread.document = true;
      if (message.text) texts.push(message.text);
      continue;
    }
    if (message.type === 'video') unread.video = true;
    else if (message.type === 'sticker' || message.type === 'other') unread.other = !message.text;
    else if (message.type === 'image') unread.image = true;
    if (message.text) texts.push(message.text);
  }

  let text = texts.join('\n').trim();
  if (!text && images.length === 0) {
    const reply = unread.audio
      ? 'Por ahora no puedo escuchar audios. ¿Me lo puedes escribir?'
      : unread.document
        ? 'No pude leer ese archivo. Envíalo en PDF, Word, Excel o texto, o cuéntame por escrito qué necesitas.'
        : unread.video
          ? 'No puedo ver videos. ¿Me cuentas por escrito o con una foto qué necesitas?'
          : unread.image
            ? 'Por ahora no puedo ver imágenes. ¿Me cuentas por escrito qué necesitas?'
            : 'Por ahora solo puedo leer mensajes de texto. ¿Me cuentas por escrito qué necesitas?';
    return { messages: await deliver(conv, [{ type: 'text', text: reply }]), trace };
  }
  // Lo que el cliente envió sin poder entenderse se le avisa a la IA para que lo diga.
  const notes = [
    unread.audio ? 'una nota de voz que no se pudo transcribir' : null,
    unread.document ? 'un archivo que no se pudo leer' : null,
    unread.video ? 'un video (no puedes verlo)' : null,
    unread.image ? 'una imagen que no puedes ver' : null,
  ].filter(Boolean);
  const unreadNote = notes.length ? `(El cliente también envió ${notes.join(', ')}; pídele que lo escriba si lo necesitas.)` : '';
  /** Texto de los archivos de este lote: también pasa por los filtros. */
  const documentText = items
    .map(({ message }) => documentOf(message)?.text ?? '')
    .filter(Boolean)
    .join('\n');

  // --- Respuesta a un menú numerado ---
  const previousBot = lastBotMessage(conv.id);
  const options = quickRepliesOf(previousBot);
  const n = Number(text);
  let menuChoice: string | null = null;
  if (options.length && Number.isInteger(n) && n >= 1 && n <= options.length) {
    menuChoice = options[n - 1]!;
    text = menuChoice;
    trace.push({ step: 'opción de menú', detail: text });
  }

  // --- Bienvenida (sin gastar IA) ---
  const isFirstContact = !previousBot;
  if (isFirstContact && bot.welcomeMessage && isTrivialMessage(text) && images.length === 0 && documents === 0) {
    trace.push({ step: 'bienvenida' });
    return { messages: await deliver(conv, [{ type: 'text', text: bot.welcomeMessage, quickReplies: bot.quickReplies }]), trace };
  }

  // --- Guardarraíles previos (también sobre el contenido de los archivos) ---
  const pre = preCheck(documentText ? `${text}\n${documentText}` : text, guardrails);
  if (pre.action === 'reply') {
    events.log('guardrail', { reason: pre.reason, text: text.slice(0, 300) }, conv.id);
    trace.push({ step: 'bloqueado', detail: pre.reason });
    return { messages: await deliver(conv, [{ type: 'text', text: pre.reply }]), trace };
  }

  try {
    const provider = getProvider();
    const decision = await classifyTopic(provider, {
      text: documentText ? `${text}\n[Inicio del archivo]: ${documentText.slice(0, 1500)}` : text,
      lastBotMessage: previousBot?.text,
      business,
      guardrails,
      categories: catalog.categories().map((c) => c.category),
      model: ai.classifierModel || undefined,
    });
    if (decision.action === 'reply') {
      events.log('guardrail', { reason: decision.reason, text: text.slice(0, 300) }, conv.id);
      trace.push({ step: 'fuera de tema', detail: decision.reason });
      return { messages: await deliver(conv, [{ type: 'text', text: decision.reply }]), trace };
    }

    // --- Agente ---
    const system = buildSystemPrompt({ business, bot, guardrails, channel: conv.channel, customerName: conv.name });
    const history = conversations.history(conv.id, bot.historyMessages);
    const messages = historyToAgentMessages(history, images);
    // Si respondió con el número de una opción del menú, se aclara a la IA qué opción eligió.
    const lastUser = [...messages].reverse().find((m) => m.role === 'user');
    if (menuChoice && lastUser && lastUser.role === 'user') lastUser.text += `\n(El cliente eligió la opción del menú: "${menuChoice}")`;
    if (unreadNote && lastUser && lastUser.role === 'user') lastUser.text += `\n${unreadNote}`;
    const ctx: ToolContext = { conversation: conv, outbox: [], sentImages: new Set(), handedOff: false };
    let reply = await runAgent({ provider, system, messages, ctx, temperature: ai.temperature, maxTokens: ai.maxTokens, trace });

    // --- Guardarraíles posteriores ---
    if (leaksSystemPrompt(reply, system)) {
      events.log('guardrail', { reason: 'intento de filtrar instrucciones' }, conv.id);
      reply = guardrails.blockedReply;
      ctx.outbox.length = 0;
    }
    const sanitized = sanitizeLinks(reply, allowedDomains(business, guardrails, catalog.search(text, { limit: 10 }).map((p) => p.url ?? '')));
    if (sanitized.removed.length) {
      events.log('guardrail', { reason: 'enlaces no autorizados eliminados', urls: sanitized.removed }, conv.id);
      trace.push({ step: 'enlaces eliminados', detail: sanitized.removed });
    }
    reply = limitLength(sanitized.text, bot.maxReplyChars);

    const out: OutgoingItem[] = [];
    if (reply) out.push(...(heardVoice && bot.voiceReplies ? await voiceReply(reply, business.language, trace, conv.id) : [{ type: 'text' as const, text: reply }]));
    out.push(...ctx.outbox);
    if (out.length === 0) out.push({ type: 'text', text: bot.errorMessage });
    return { messages: await deliver(conv, out), trace };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    log.error({ err: msg, conversation: conv.id }, 'Error generando respuesta');
    events.log('error', { message: msg }, conv.id);
    trace.push({ step: 'error', detail: msg });
    const text = err instanceof AiConfigError && conv.channel === 'test' ? `[Configuración] ${msg}` : bot.errorMessage;
    return { messages: await deliver(conv, [{ type: 'text', text }]), trace };
  }
}

const LANGUAGES: Record<string, string> = { es: 'español', en: 'inglés', pt: 'portugués', fr: 'francés', it: 'italiano' };

/**
 * Convierte la respuesta (ya filtrada) en nota de voz. Si no hay servicio de voz, el texto
 * es muy largo o la voz falla, se responde en texto. Los enlaces se envían escritos.
 */
async function voiceReply(reply: string, language: string, trace: TraceEntry[], convId: number): Promise<OutgoingItem[]> {
  const text: OutgoingItem[] = [{ type: 'text', text: reply }];
  const cfg = resolveVoice(settings.get('ai'));
  if (!cfg) {
    trace.push({ step: 'respuesta en texto: no hay servicio de voz configurado' });
    return text;
  }
  if (reply.length > VOICE_MAX_CHARS) {
    trace.push({ step: 'respuesta en texto: demasiado larga para audio' });
    return text;
  }
  try {
    const note = await synthesizeVoiceNote(cfg, reply, LANGUAGES[language.toLowerCase().slice(0, 2)] ?? language);
    trace.push({ step: 'respuesta con voz', detail: { servicio: cfg.provider, modelo: cfg.model, voz: cfg.voice } });
    const links = linksOf(reply);
    return [{ type: 'audio', text: reply, ...note }, ...(links.length ? [{ type: 'text' as const, text: links.join('\n') }] : [])];
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    log.warn({ err: msg }, 'No se pudo generar la nota de voz');
    events.log('error', { message: `Respuesta con voz: ${msg}` }, convId);
    trace.push({ step: 'voz falló: se responde en texto', detail: msg });
    return text;
  }
}

/** Envía por el canal y guarda los mensajes salientes del bot. */
export async function deliver(conv: Conversation, items: OutgoingItem[], author: 'bot' | 'agent' = 'bot'): Promise<Message[]> {
  const handler = handlers.get(conv.channel);
  let ids: (string | null)[] = [];
  if (handler) {
    try {
      ids = await handler.deliver(conv, items);
    } catch (err) {
      log.error({ err, channel: conv.channel }, 'Error enviando mensaje');
      events.log('error', { message: `No se pudo enviar por ${conv.channel}: ${err instanceof Error ? err.message : String(err)}` }, conv.id);
    }
  }
  return items.map((item, i) => {
    const externalId = ids[i] ?? null;
    if (externalId) {
      botSentIds.add(externalId);
      if (botSentIds.size > 5000) botSentIds.delete(botSentIds.values().next().value!);
    }
    return conversations.addMessage(conv.id, {
      direction: 'out',
      author,
      type: item.type,
      text: item.type === 'image' ? (item.caption ?? null) : item.text,
      mediaUrl: item.type === 'image' ? (item.publicPath ?? item.url) : item.type === 'audio' ? item.publicPath : null,
      externalId,
      meta: item.type === 'text' && item.quickReplies?.length ? { quickReplies: item.quickReplies } : null,
    });
  });
}
