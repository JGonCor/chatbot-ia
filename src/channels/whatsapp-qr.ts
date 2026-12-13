import fs from 'node:fs';
import path from 'node:path';
import QRCode from 'qrcode';
import type { Client as WClient, Message as WMessage } from 'whatsapp-web.js';
import { receive, wasSentByBot } from '../bot/engine.js';
import type { OutgoingItem } from '../bot/tools.js';
import { conversations, type Conversation, type MessageType } from '../conversations/repository.js';
import { dataDir, env } from '../env.js';
import type { ChannelStatus } from '../events.js';
import { childLogger } from '../logger.js';
import { settings } from '../settings/store.js';
import { numberedOptions, toWhatsAppFormat, type WhatsAppAdapter } from './types.js';
import { pauseForHuman } from './whatsapp-cloud.js';

const log = childLogger('whatsapp-qr');
const sessionDir = path.join(dataDir, 'wwebjs');

type WwebjsModule = typeof import('whatsapp-web.js');

/**
 * Conexión por código QR (WhatsApp Web automatizado con whatsapp-web.js).
 * Ideal para empezar rápido; para alto volumen se recomienda la API oficial.
 */
export class WhatsAppQrAdapter implements WhatsAppAdapter {
  readonly mode = 'qr' as const;
  private client: WClient | null = null;
  private lib: WwebjsModule | null = null;
  private state: ChannelStatus = { state: 'starting', updatedAt: new Date().toISOString() };
  private stopped = false;
  private reconnectAttempts = 0;
  /** Textos enviados recientemente por el bot por chat (para no confundirlos con respuestas humanas). */
  private recentSends = new Map<string, { text: string; at: number }[]>();

  constructor(private readonly onStatus: (s: ChannelStatus) => void) {}

  private setState(state: ChannelStatus['state'], detail?: string, extra: Partial<ChannelStatus> = {}): void {
    this.state = { state, detail, qr: null, account: this.state.account ?? null, ...extra, updatedAt: new Date().toISOString() };
    this.onStatus(this.state);
  }

  status(): ChannelStatus {
    return this.state;
  }

  async start(): Promise<void> {
    this.stopped = false;
    this.setState('starting', 'Iniciando navegador de WhatsApp Web…');
    try {
      const mod = (await import('whatsapp-web.js')) as WwebjsModule & { default?: WwebjsModule };
      this.lib = mod.default ?? mod;
    } catch {
      this.setState('error', 'No está instalada la dependencia whatsapp-web.js. Ejecuta: npm install whatsapp-web.js');
      return;
    }
    const { Client, LocalAuth } = this.lib;
    const client = new Client({
      authStrategy: new LocalAuth({ dataPath: sessionDir }),
      puppeteer: {
        headless: true,
        executablePath: env.CHROME_PATH || process.env.PUPPETEER_EXECUTABLE_PATH || undefined,
        args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--no-first-run'],
      },
    });
    this.client = client;

    client.on('qr', (qr: string) => {
      void QRCode.toDataURL(qr, { margin: 1, width: 320 }).then((dataUrl) => this.setState('qr', 'Escanea el código con WhatsApp → Dispositivos vinculados.', { qr: dataUrl }));
    });
    client.on('authenticated', () => this.setState('starting', 'Autenticado, cargando chats…'));
    client.on('auth_failure', (msg: string) => this.setState('error', `Fallo de autenticación: ${msg}. Cierra la sesión y vuelve a escanear.`));
    client.on('ready', () => {
      this.reconnectAttempts = 0;
      const info = client.info;
      this.setState('connected', 'Conectado por QR.', { account: info ? `${info.pushname ?? ''} · +${info.wid?.user ?? ''}`.trim() : null });
    });
    client.on('disconnected', (reason: string) => {
      this.setState('disconnected', `Desconectado: ${reason}`);
      void this.scheduleReconnect();
    });
    client.on('message', (msg: WMessage) => void this.onMessage(msg).catch((err: unknown) => log.error({ err }, 'Error procesando mensaje')));
    client.on('message_create', (msg: WMessage) => this.onOwnMessage(msg));

    try {
      await client.initialize();
    } catch (err) {
      this.setState('error', `No se pudo iniciar WhatsApp Web: ${err instanceof Error ? err.message : String(err)}`);
      void this.scheduleReconnect();
    }
  }

  private async scheduleReconnect(): Promise<void> {
    if (this.stopped) return;
    this.reconnectAttempts++;
    if (this.reconnectAttempts > 5) {
      this.setState('error', 'No se pudo reconectar tras varios intentos. Reinicia el canal desde el panel.');
      return;
    }
    const delay = Math.min(60_000, 2_000 * 2 ** this.reconnectAttempts);
    log.warn({ delay }, 'Reintentando conexión de WhatsApp');
    setTimeout(() => {
      if (this.stopped) return;
      void this.client
        ?.destroy()
        .catch(() => undefined)
        .finally(() => void this.start());
    }, delay);
  }

  async stop(): Promise<void> {
    this.stopped = true;
    try {
      await this.client?.destroy();
    } catch {
      /* ya cerrado */
    }
    this.client = null;
    this.setState('disabled');
  }

  async logout(): Promise<void> {
    try {
      await this.client?.logout();
    } catch {
      /* sesión ya cerrada */
    }
    await this.stop();
    fs.rmSync(sessionDir, { recursive: true, force: true });
  }

  private rememberSend(chatId: string, text: string): void {
    const list = (this.recentSends.get(chatId) ?? []).filter((s) => Date.now() - s.at < 120_000);
    list.push({ text, at: Date.now() });
    this.recentSends.set(chatId, list.slice(-20));
  }

  private isRecentBotText(chatId: string, text: string): boolean {
    return (this.recentSends.get(chatId) ?? []).some((s) => Date.now() - s.at < 120_000 && s.text.trim() === text.trim());
  }

  /** Mensajes escritos desde el teléfono vinculado: si no los envió el bot, es un humano atendiendo. */
  private onOwnMessage(msg: WMessage): void {
    if (!msg.fromMe || msg.to.endsWith('@g.us') || msg.to === 'status@broadcast') return;
    const id = msg.id._serialized;
    if (wasSentByBot(id) || this.isRecentBotText(msg.to, msg.body ?? '') || conversations.hasExternalMessage(id)) return;
    const conv = conversations.find('whatsapp', msg.to);
    if (!conv) return;
    conversations.addMessage(conv.id, { direction: 'out', author: 'agent', type: msg.hasMedia ? 'image' : 'text', text: msg.body || null, externalId: id, meta: { source: 'telefono' } });
    if (settings.get('channels').whatsapp.pauseOnHumanReply) pauseForHuman(conv);
  }

  private async onMessage(msg: WMessage): Promise<void> {
    if (msg.fromMe || msg.from.endsWith('@g.us') || msg.from === 'status@broadcast' || msg.isStatus) return;
    const map: Record<string, MessageType> = { chat: 'text', ptt: 'audio', audio: 'audio', image: 'image', video: 'video', document: 'document', sticker: 'sticker', location: 'location' };
    const type: MessageType = map[msg.type] ?? 'other';
    if (msg.type === 'e2e_notification' || msg.type === 'notification_template' || msg.type === 'revoked') return;

    let name: string | null = null;
    let phone: string | null = null;
    try {
      const contact = await msg.getContact();
      name = contact.pushname || contact.name || null;
      phone = contact.number || null;
    } catch {
      /* contacto no disponible */
    }

    let media: { buffer: Buffer; mimeType: string; filename?: string | null } | null = null;
    if (msg.hasMedia && (type === 'audio' || type === 'image')) {
      try {
        const m = await msg.downloadMedia();
        if (m?.data) media = { buffer: Buffer.from(m.data, 'base64'), mimeType: m.mimetype, filename: m.filename ?? null };
      } catch (err) {
        log.warn({ err }, 'No se pudo descargar el archivo');
      }
    }

    const text = type === 'location' ? `[Ubicación compartida] (${msg.location?.latitude}, ${msg.location?.longitude})` : msg.body || null;
    await receive({ channel: 'whatsapp', externalId: msg.from, name, phone, type, text: type === 'audio' ? null : text, media, externalMessageId: msg.id._serialized });
  }

  async typing(conv: Conversation): Promise<void> {
    const chat = await this.client?.getChatById(conv.external_id);
    await chat?.sendStateTyping();
  }

  async deliver(conv: Conversation, items: OutgoingItem[]): Promise<(string | null)[]> {
    if (!this.client || this.state.state !== 'connected' || !this.lib) throw new Error('WhatsApp (QR) no está conectado');
    const { MessageMedia } = this.lib;
    const ids: (string | null)[] = [];
    for (const item of items) {
      if (item.type === 'text') {
        const text = numberedOptions(toWhatsAppFormat(item.text), item.quickReplies);
        this.rememberSend(conv.external_id, text);
        const sent = await this.client.sendMessage(conv.external_id, text);
        ids.push(sent.id._serialized);
      } else {
        const media = item.filePath ? MessageMedia.fromFilePath(item.filePath) : item.url ? await MessageMedia.fromUrl(item.url, { unsafeMime: true }) : null;
        if (!media) {
          ids.push(null);
          continue;
        }
        this.rememberSend(conv.external_id, item.caption ?? '');
        const sent = await this.client.sendMessage(conv.external_id, media, { caption: item.caption });
        ids.push(sent.id._serialized);
      }
      await new Promise((r) => setTimeout(r, 400)); // pequeña pausa para respetar el orden
    }
    return ids;
  }
}
