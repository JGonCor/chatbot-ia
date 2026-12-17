import fs from 'node:fs';
import path from 'node:path';
import QRCode from 'qrcode';
import { DisconnectReason, downloadMediaMessage, makeWASocket, type WAMessage, type WAMessageKey, type proto } from 'baileys';
import { receive, wasSentByBot, type IncomingMedia } from '../bot/engine.js';
import type { OutgoingItem } from '../bot/tools.js';
import { conversations, type Conversation } from '../conversations/repository.js';
import { dataDir } from '../env.js';
import type { ChannelStatus } from '../events.js';
import { childLogger, logger } from '../logger.js';
import { settings } from '../settings/store.js';
import { openBaileysAuth, type BaileysAuth } from './baileys-auth.js';
import { chatJid, formatPairingCode, isIgnoredJid, normalizePairingPhone, parseMessage, phoneFromJid, type MediaKind } from './baileys-parse.js';
import { numberedOptions, toWhatsAppFormat, type WhatsAppAdapter } from './types.js';
import { pauseForHuman } from './whatsapp-cloud.js';

const log = childLogger('whatsapp-qr');
/** Registros internos de Baileys: solo advertencias para no llenar el log. */
const baileysLogger = logger.child({ module: 'baileys' }, { level: 'warn' });

export const whatsappSessionDir = path.join(dataDir, 'whatsapp');
const authDbPath = () => path.join(whatsappSessionDir, 'sesion.db');
/** Carpeta de la versión anterior (Chromium + whatsapp-web.js). */
const legacySessionDir = path.join(dataDir, 'wwebjs');

/** Tamaño máximo que se descarga de cada tipo de archivo recibido. */
const MAX_DOWNLOAD: Record<MediaKind, number> = {
  image: 10 * 1024 * 1024,
  audio: 16 * 1024 * 1024,
  document: 20 * 1024 * 1024,
  video: 0, // los videos no se descargan: el bot no los puede ver
  sticker: 0,
};

/** Vigencia aproximada de un código de vinculación. */
const PAIRING_TTL_MS = 3 * 60_000;

type Socket = ReturnType<typeof makeWASocket>;

/**
 * Conexión de un WhatsApp normal como "dispositivo vinculado" con Baileys: habla
 * directo con los servidores de WhatsApp, sin navegador. Se vincula con un código QR
 * o con un código de 8 caracteres. No es la API oficial: conviene para volumen bajo.
 */
export class WhatsAppQrAdapter implements WhatsAppAdapter {
  readonly mode = 'qr' as const;
  private sock: Socket | null = null;
  private auth: BaileysAuth | null = null;
  private state: ChannelStatus = { state: 'starting', updatedAt: new Date().toISOString() };
  private stopped = false;
  private qrShown = false;
  private qrWaiters: (() => void)[] = [];
  private pairing: { code: string; phone: string; expiresAt: number } | null = null;
  private loggedOutRestarts = 0;
  private networkRetries = 0;
  /** Textos enviados recientemente por el bot por chat (para no confundirlos con respuestas humanas). */
  private recentSends = new Map<string, { text: string; at: number }[]>();
  /** Último mensaje recibido por chat, para marcarlo como leído al responder. */
  private lastInbound = new Map<string, WAMessageKey>();
  /** Mensajes enviados (para reenviarlos si el teléfono del cliente pide reintento). */
  private sentCache = new Map<string, proto.IMessage>();

  constructor(private readonly onStatus: (s: ChannelStatus) => void) {}

  private setState(state: ChannelStatus['state'], detail?: string, extra: Partial<ChannelStatus> = {}): void {
    this.state = { state, detail, qr: null, pairingCode: null, account: this.state.account ?? null, ...extra, updatedAt: new Date().toISOString() };
    this.onStatus(this.state);
  }

  status(): ChannelStatus {
    return this.state;
  }

  async start(): Promise<void> {
    this.stopped = false;
    this.qrShown = false;
    this.setState('starting', 'Conectando con WhatsApp…');
    if (fs.existsSync(legacySessionDir)) {
      // La sesión de Chromium ya no sirve y ocupa espacio.
      fs.rmSync(legacySessionDir, { recursive: true, force: true });
      log.info('Se borró la sesión anterior de WhatsApp Web (Chromium); hay que vincular de nuevo.');
    }
    try {
      this.auth = await openBaileysAuth(authDbPath());
    } catch (err) {
      this.setState('error', `No se pudo abrir la sesión guardada: ${err instanceof Error ? err.message : String(err)}`);
      return;
    }
    const sock = makeWASocket({
      auth: this.auth.state,
      logger: baileysLogger,
      autoConnect: false,
      markOnlineOnConnect: false, // así el teléfono sigue recibiendo notificaciones
      syncFullHistory: false,
      shouldIgnoreJid: (jid) => isIgnoredJid(jid),
      getMessage: async (key) => (key.id ? this.sentCache.get(key.id) : undefined),
    });
    this.sock = sock;
    sock.ev.on('creds.update', () => void this.auth?.saveCreds());
    sock.ev.on('connection.update', (u) => void this.onConnectionUpdate(sock, u).catch((err: unknown) => log.error({ err }, 'Error en la conexión')));
    sock.ev.on('messages.upsert', ({ messages, type }) => {
      if (type !== 'notify') return;
      for (const m of messages) void this.onUpsert(m).catch((err: unknown) => log.error({ err }, 'Error procesando mensaje'));
    });
    void sock.connect().catch((err: unknown) => log.debug({ err }, 'La conexión terminó'));
  }

  private async onConnectionUpdate(sock: Socket, u: Partial<{ connection: string; qr: string; lastDisconnect: { error?: Error } }>): Promise<void> {
    if (sock !== this.sock) return;
    if (u.qr) {
      this.qrShown = true;
      this.networkRetries = 0;
      this.qrWaiters.splice(0).forEach((w) => w());
      if (this.pairing && this.pairing.expiresAt > Date.now()) return; // se está usando el código de 8 caracteres
      this.pairing = null;
      const dataUrl = await QRCode.toDataURL(u.qr, { margin: 1, width: 320 });
      if (sock === this.sock) this.setState('qr', 'Escanea el código con WhatsApp → Dispositivos vinculados, o vincula con el número de teléfono.', { qr: dataUrl });
    }
    if (u.connection === 'connecting' && this.state.state !== 'qr' && this.state.state !== 'pairing') {
      this.setState('starting', 'Conectando con WhatsApp…');
    }
    if (u.connection === 'open') {
      this.loggedOutRestarts = 0;
      this.networkRetries = 0;
      this.pairing = null;
      this.qrShown = false;
      const me = sock.user;
      const phone = phoneFromJid(me?.id ? me.id.replace(/:\d+@/, '@') : null);
      this.setState('connected', 'Conectado como dispositivo vinculado.', { account: [me?.name || me?.notify, phone ? `+${phone}` : null].filter(Boolean).join(' · ') || null });
    }
    if (u.connection === 'close') {
      const hadQr = this.qrShown;
      this.qrShown = false;
      if (this.stopped) return;
      const code = (u.lastDisconnect?.error as { output?: { statusCode?: number } } | undefined)?.output?.statusCode;
      if (code === DisconnectReason.loggedOut) {
        // Se cerró la sesión desde el teléfono: se borra y se genera un QR nuevo una vez.
        await this.resetSession();
        if (this.loggedOutRestarts++ < 1) {
          this.setState('starting', 'La sesión se cerró desde el teléfono. Generando un código nuevo…', { account: null });
          await this.start();
        } else this.setState('disconnected', 'La sesión de WhatsApp se cerró. Pulsa «Reiniciar conexión» para vincular de nuevo.', { account: null });
        return;
      }
      if (code === DisconnectReason.connectionReplaced) {
        this.setState('error', 'Otra instancia del bot abrió esta misma sesión. Deja una sola encendida y pulsa «Reiniciar conexión».');
        return;
      }
      if (code === DisconnectReason.forbidden || code === DisconnectReason.multideviceMismatch) {
        this.setState('error', `WhatsApp rechazó la conexión (código ${code}). Desvincula el número y vuelve a vincularlo.`);
        return;
      }
      if (code === DisconnectReason.restartRequired) {
        this.setState('starting', 'Vinculado. Terminando de conectar…');
        return;
      }
      if (!this.auth?.state.creds.me?.id) {
        // Sin vincular, Baileys no reintenta solo (para no generar QR sin fin).
        if (hadQr) {
          this.setState('disconnected', 'El código para vincular venció. Pulsa «Reiniciar conexión» o pide un código con el número para generar otro.');
          return;
        }
        // Ni siquiera llegó a mostrar el QR: problema de red. Se reintenta unas veces.
        const reason = u.lastDisconnect?.error?.message ?? 'sin respuesta';
        if (this.networkRetries < 5) {
          const delay = 5_000 * 2 ** this.networkRetries++;
          this.setState('disconnected', `No se pudo conectar con WhatsApp (${reason}). Reintento en ${Math.round(delay / 1000)} s.`);
          setTimeout(() => {
            if (sock === this.sock && !this.stopped) void sock.connect().catch(() => undefined);
          }, delay);
        } else this.setState('error', `No se pudo conectar con WhatsApp (${reason}). Revisa la conexión a internet del servidor y pulsa «Reiniciar conexión».`);
        return;
      }
      this.setState('disconnected', 'Se perdió la conexión con WhatsApp. Reintentando…');
    }
  }

  /** Pide un código de 8 caracteres para vincular escribiendo el número en el teléfono. */
  async requestPairingCode(rawPhone: string): Promise<{ code: string; expiresAt: string }> {
    const phone = normalizePairingPhone(rawPhone);
    if (!this.sock || !this.auth) throw new Error('La conexión de WhatsApp no está iniciada. Guarda el modo «Dispositivo vinculado» primero.');
    if (this.auth.state.creds.registered) throw new Error('Ya hay un número vinculado. Desvincúlalo antes de vincular otro.');
    if (!this.qrShown) {
      // La conexión pudo detenerse cuando venció el QR: se abre de nuevo y se espera a que esté lista.
      void this.sock.connect().catch(() => undefined);
      await new Promise<void>((resolve, reject) => {
        const done = () => {
          clearTimeout(timer);
          resolve();
        };
        const timer = setTimeout(() => {
          this.qrWaiters = this.qrWaiters.filter((w) => w !== done);
          reject(new Error('WhatsApp no respondió a tiempo. Intenta de nuevo en un momento.'));
        }, 25_000);
        this.qrWaiters.push(done);
      });
    }
    let raw: string;
    try {
      raw = await this.sock.requestPairingCode(phone);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new Error(/rate|overlimit|429/i.test(msg) ? 'WhatsApp está limitando los intentos. Espera unos minutos antes de pedir otro código.' : `WhatsApp no entregó el código: ${msg}`);
    }
    const code = formatPairingCode(raw);
    const expiresAt = Date.now() + PAIRING_TTL_MS;
    this.pairing = { code, phone, expiresAt };
    this.setState('pairing', `Escribe este código en el WhatsApp del número +${phone}.`, { pairingCode: code, pairingPhone: phone, pairingExpiresAt: new Date(expiresAt).toISOString() });
    return { code, expiresAt: new Date(expiresAt).toISOString() };
  }

  private async resetSession(): Promise<void> {
    const sock = this.sock;
    this.sock = null;
    await sock?.destroy().catch(() => undefined);
    try {
      this.auth?.close();
    } catch {
      /* ya cerrada */
    }
    this.auth = null;
    this.pairing = null;
    fs.rmSync(whatsappSessionDir, { recursive: true, force: true });
  }

  async stop(): Promise<void> {
    this.stopped = true;
    const sock = this.sock;
    this.sock = null;
    try {
      await sock?.destroy();
    } catch {
      /* ya cerrado */
    }
    try {
      this.auth?.close();
    } catch {
      /* ya cerrada */
    }
    this.auth = null;
    this.setState('disabled');
  }

  async logout(): Promise<void> {
    this.stopped = true;
    try {
      if (this.auth?.state.creds.registered) await this.sock?.logout();
    } catch {
      /* sesión ya cerrada */
    }
    await this.stop();
    fs.rmSync(whatsappSessionDir, { recursive: true, force: true });
  }

  private rememberSend(chatId: string, text: string): void {
    const list = (this.recentSends.get(chatId) ?? []).filter((s) => Date.now() - s.at < 120_000);
    list.push({ text, at: Date.now() });
    this.recentSends.set(chatId, list.slice(-20));
  }

  private isRecentBotText(chatId: string, text: string): boolean {
    return (this.recentSends.get(chatId) ?? []).some((s) => Date.now() - s.at < 120_000 && s.text.trim() === text.trim());
  }

  private rememberSent(sent: WAMessage | undefined): string | null {
    const id = sent?.key.id ?? null;
    if (id && sent?.message) {
      this.sentCache.set(id, sent.message);
      if (this.sentCache.size > 300) this.sentCache.delete(this.sentCache.keys().next().value!);
    }
    return id;
  }

  private async download(m: WAMessage, kind: MediaKind, size: number | null): Promise<Buffer | null> {
    const max = MAX_DOWNLOAD[kind];
    const sock = this.sock;
    if (!max || (size !== null && size > max) || !sock) return null;
    try {
      const buffer = await downloadMediaMessage(m, 'buffer', {}, { logger: baileysLogger, reuploadRequest: (msg) => sock.updateMediaMessage(msg) });
      return buffer.length <= max ? buffer : null;
    } catch (err) {
      log.warn({ err }, 'No se pudo descargar el archivo');
      return null;
    }
  }

  private async onUpsert(m: WAMessage): Promise<void> {
    const jid = chatJid(m.key);
    if (!jid || isIgnoredJid(jid) || !m.message) return;
    const parsed = parseMessage(m);
    if (!parsed) return;
    const id = m.key.id ?? null;

    if (m.key.fromMe) {
      // Escrito desde el teléfono vinculado: si no lo envió el bot, es un humano atendiendo.
      if (!id || wasSentByBot(id) || this.sentCache.has(id) || this.isRecentBotText(jid, parsed.text ?? '') || conversations.hasExternalMessage(id)) return;
      const conv = conversations.find('whatsapp', jid);
      if (!conv) return;
      conversations.addMessage(conv.id, { direction: 'out', author: 'agent', type: parsed.type, text: parsed.text, externalId: id, meta: { source: 'telefono' } });
      if (settings.get('channels').whatsapp.pauseOnHumanReply) pauseForHuman(conv);
      return;
    }

    this.lastInbound.set(jid, m.key);
    let media: IncomingMedia | null = null;
    if (parsed.media) {
      const buffer = await this.download(m, parsed.media.kind, parsed.media.size);
      if (buffer) media = { buffer, mimeType: parsed.media.mimeType, filename: parsed.media.filename };
    }
    await receive({
      channel: 'whatsapp',
      externalId: jid,
      name: m.pushName || null,
      phone: phoneFromJid(jid) ?? phoneFromJid(m.key.remoteJidAlt),
      type: parsed.type,
      text: parsed.type === 'audio' ? null : parsed.text,
      media,
      externalMessageId: id,
    });
  }

  async typing(conv: Conversation): Promise<void> {
    if (!this.sock || this.state.state !== 'connected') return;
    const key = this.lastInbound.get(conv.external_id);
    if (key) await this.sock.readMessages([key]).catch(() => undefined);
    await this.sock.sendPresenceUpdate('composing', conv.external_id);
  }

  async deliver(conv: Conversation, items: OutgoingItem[]): Promise<(string | null)[]> {
    const sock = this.sock;
    if (!sock || this.state.state !== 'connected') throw new Error('WhatsApp (dispositivo vinculado) no está conectado');
    const jid = conv.external_id;
    const ids: (string | null)[] = [];
    for (const item of items) {
      if (item.type === 'text') {
        const text = numberedOptions(toWhatsAppFormat(item.text), item.quickReplies);
        this.rememberSend(jid, text);
        ids.push(this.rememberSent(await sock.sendMessage(jid, { text })));
      } else if (item.type === 'audio') {
        this.rememberSend(jid, '');
        ids.push(this.rememberSent(await sock.sendMessage(jid, { audio: { url: item.filePath }, mimetype: 'audio/ogg; codecs=opus', ptt: true })));
      } else {
        const source = item.filePath && fs.existsSync(item.filePath) ? { url: item.filePath } : item.url && /^https?:\/\//.test(item.url) ? { url: item.url } : null;
        if (!source) {
          ids.push(null);
          continue;
        }
        this.rememberSend(jid, item.caption ?? '');
        ids.push(this.rememberSent(await sock.sendMessage(jid, { image: source, caption: item.caption })));
      }
      await new Promise((r) => setTimeout(r, 400)); // pequeña pausa para respetar el orden
    }
    await sock.sendPresenceUpdate('paused', jid).catch(() => undefined);
    return ids;
  }
}
