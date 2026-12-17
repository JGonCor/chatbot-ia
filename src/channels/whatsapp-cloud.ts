import fs from 'node:fs';
import path from 'node:path';
import { receive, wasSentByBot } from '../bot/engine.js';
import type { OutgoingItem } from '../bot/tools.js';
import { IMAGE_MIME } from '../catalog/images.js';
import { conversations, events, type Conversation, type MessageType } from '../conversations/repository.js';
import type { ChannelStatus } from '../events.js';
import { hmacSha256Hex, safeEqual } from '../lib/crypto.js';
import { fetchJson, withRetry } from '../lib/retry.js';
import { childLogger } from '../logger.js';
import type { ChannelSettings } from '../settings/schema.js';
import { settings } from '../settings/store.js';
import { numberedOptions, toWhatsAppFormat, type WhatsAppAdapter } from './types.js';

const log = childLogger('whatsapp-cloud');

type CloudConfig = ChannelSettings['whatsapp']['cloud'];

interface WebhookMessage {
  from: string;
  id: string;
  timestamp?: string;
  type: string;
  text?: { body: string };
  image?: { id: string; mime_type?: string; caption?: string };
  audio?: { id: string; mime_type?: string };
  video?: { id: string; mime_type?: string; caption?: string };
  document?: { id: string; mime_type?: string; caption?: string; filename?: string };
  sticker?: { id: string; mime_type?: string };
  location?: { latitude: number; longitude: number; name?: string; address?: string };
  interactive?: { type: string; button_reply?: { id: string; title: string }; list_reply?: { id: string; title: string; description?: string } };
  button?: { text: string; payload?: string };
  reaction?: { emoji?: string };
}

interface WebhookEcho {
  from: string;
  to: string;
  id: string;
  type: string;
  text?: { body: string };
  image?: { caption?: string };
}

interface WebhookValue {
  metadata?: { phone_number_id?: string; display_phone_number?: string };
  contacts?: { wa_id: string; profile?: { name?: string } }[];
  messages?: WebhookMessage[];
  message_echoes?: WebhookEcho[];
  statuses?: { id: string; status: string; errors?: { code: number; title: string }[] }[];
}

export interface WebhookBody {
  object?: string;
  entry?: { id: string; changes?: { field: string; value: WebhookValue }[] }[];
}

/** Verifica la firma X-Hub-Signature-256 de Meta. */
export function verifySignature(rawBody: Buffer, header: string | undefined, appSecret: string): boolean {
  if (!appSecret) return true; // Sin App Secret configurado no se puede verificar (se advierte en el panel).
  if (!header?.startsWith('sha256=')) return false;
  return safeEqual(header.slice(7), hmacSha256Hex(appSecret, rawBody));
}

export class WhatsAppCloudAdapter implements WhatsAppAdapter {
  private state: ChannelStatus = { state: 'starting', updatedAt: new Date().toISOString() };
  private mediaCache = new Map<string, { id: string; at: number }>();

  constructor(
    readonly mode: 'cloud' | 'coexistence',
    private readonly cfg: CloudConfig,
    private readonly onStatus: (s: ChannelStatus) => void,
  ) {}

  private get base(): string {
    return `https://graph.facebook.com/${this.cfg.graphVersion || 'v23.0'}`;
  }

  private headers(json = true): Record<string, string> {
    return { Authorization: `Bearer ${this.cfg.accessToken}`, ...(json ? { 'Content-Type': 'application/json' } : {}) };
  }

  private setState(state: ChannelStatus['state'], detail?: string, account?: string | null): void {
    this.state = { state, detail, account: account ?? this.state.account ?? null, updatedAt: new Date().toISOString() };
    this.onStatus(this.state);
  }

  status(): ChannelStatus {
    return this.state;
  }

  async start(): Promise<void> {
    if (!this.cfg.phoneNumberId || !this.cfg.accessToken) {
      this.setState('error', 'Faltan el Phone Number ID o el Access Token de la API de WhatsApp.');
      return;
    }
    try {
      const info = await fetchJson<{ display_phone_number?: string; verified_name?: string; quality_rating?: string }>(
        `${this.base}/${this.cfg.phoneNumberId}?fields=display_phone_number,verified_name,quality_rating`,
        { headers: this.headers(false), timeoutMs: 15_000 },
      );
      const account = [info.verified_name, info.display_phone_number].filter(Boolean).join(' · ');
      const warn = this.cfg.appSecret ? '' : ' Configura el App Secret para verificar la firma de los webhooks.';
      this.setState('ready', `${this.mode === 'coexistence' ? 'Coexistencia activa (API + app WhatsApp Business).' : 'API oficial conectada.'} Calidad: ${info.quality_rating ?? 'N/D'}.${warn}`, account);
    } catch (err) {
      this.setState('error', `No se pudo validar la cuenta: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  async stop(): Promise<void> {
    this.setState('disabled');
  }

  private async post(body: Record<string, unknown>): Promise<string | null> {
    const res = await withRetry(
      () =>
        fetchJson<{ messages?: { id: string }[] }>(`${this.base}/${this.cfg.phoneNumberId}/messages`, {
          method: 'POST',
          headers: this.headers(),
          body: JSON.stringify({ messaging_product: 'whatsapp', recipient_type: 'individual', ...body }),
          timeoutMs: 30_000,
        }),
      { retries: 2 },
    );
    return res.messages?.[0]?.id ?? null;
  }

  private async uploadMedia(filePath: string, mimeType?: string): Promise<string> {
    const cached = this.mediaCache.get(filePath);
    if (cached && Date.now() - cached.at < 20 * 86400_000) return cached.id;
    const mime = mimeType ?? IMAGE_MIME[path.extname(filePath).toLowerCase()] ?? 'image/jpeg';
    const form = new FormData();
    form.append('messaging_product', 'whatsapp');
    form.append('type', mime);
    form.append('file', new Blob([new Uint8Array(fs.readFileSync(filePath))], { type: mime }), path.basename(filePath));
    const res = await fetchJson<{ id: string }>(`${this.base}/${this.cfg.phoneNumberId}/media`, {
      method: 'POST',
      headers: this.headers(false),
      body: form,
      timeoutMs: 60_000,
    });
    this.mediaCache.set(filePath, { id: res.id, at: Date.now() });
    return res.id;
  }

  private interactive(text: string, options: string[]): Record<string, unknown> | null {
    if (!settings.get('channels').whatsapp.interactive || options.length === 0) return null;
    const body = { text: text.slice(0, 1024) };
    if (options.length <= 3 && options.every((o) => o.length <= 20)) {
      return {
        type: 'interactive',
        interactive: { type: 'button', body, action: { buttons: options.map((o, i) => ({ type: 'reply', reply: { id: `qr_${i + 1}`, title: o } })) } },
      };
    }
    if (options.length <= 10 && options.every((o) => o.length <= 72)) {
      return {
        type: 'interactive',
        interactive: {
          type: 'list',
          body,
          action: {
            button: 'Ver opciones',
            sections: [
              {
                title: 'Opciones',
                rows: options.map((o, i) => (o.length <= 24 ? { id: `qr_${i + 1}`, title: o } : { id: `qr_${i + 1}`, title: `Opción ${i + 1}`, description: o })),
              },
            ],
          },
        },
      };
    }
    return null;
  }

  async deliver(conv: Conversation, items: OutgoingItem[]): Promise<(string | null)[]> {
    const ids: (string | null)[] = [];
    for (const item of items) {
      if (item.type === 'text') {
        const text = toWhatsAppFormat(item.text);
        const interactive = this.interactive(text, item.quickReplies ?? []);
        ids.push(await this.post({ to: conv.external_id, ...(interactive ?? { type: 'text', text: { body: numberedOptions(text, item.quickReplies).slice(0, 4096), preview_url: true } }) }));
      } else if (item.type === 'audio') {
        // OGG/Opus: WhatsApp lo muestra como nota de voz.
        ids.push(await this.post({ to: conv.external_id, type: 'audio', audio: { id: await this.uploadMedia(item.filePath, 'audio/ogg') } }));
      } else {
        const image = item.url && /^https:\/\//.test(item.url) ? { link: item.url } : item.filePath ? { id: await this.uploadMedia(item.filePath) } : null;
        ids.push(image ? await this.post({ to: conv.external_id, type: 'image', image: { ...image, caption: item.caption?.slice(0, 1024) } }) : null);
      }
    }
    return ids;
  }

  private lastInbound = new Map<string, string>();

  async typing(conv: Conversation): Promise<void> {
    const messageId = this.lastInbound.get(conv.external_id);
    if (!messageId) return;
    await this.post({ status: 'read', message_id: messageId, typing_indicator: { type: 'text' } }).catch(() => undefined);
  }

  private async downloadMedia(mediaId: string): Promise<{ buffer: Buffer; mimeType: string }> {
    const meta = await fetchJson<{ url: string; mime_type: string }>(`${this.base}/${mediaId}`, { headers: this.headers(false), timeoutMs: 20_000 });
    const res = await fetch(meta.url, { headers: this.headers(false), signal: AbortSignal.timeout(60_000) });
    if (!res.ok) throw new Error(`No se pudo descargar el archivo (${res.status})`);
    return { buffer: Buffer.from(await res.arrayBuffer()), mimeType: meta.mime_type };
  }

  /** Procesa el cuerpo de un webhook de Meta. */
  async handleWebhook(body: WebhookBody): Promise<void> {
    for (const entry of body.entry ?? []) {
      for (const change of entry.changes ?? []) {
        const value = change.value;
        if (value.metadata?.phone_number_id && value.metadata.phone_number_id !== this.cfg.phoneNumberId) continue;

        if (change.field === 'messages') {
          for (const status of value.statuses ?? []) {
            if (status.status === 'failed') {
              events.log('channel', { channel: 'whatsapp', error: status.errors?.[0]?.title ?? 'Mensaje no entregado', code: status.errors?.[0]?.code });
            }
          }
          for (const msg of value.messages ?? []) {
            const contact = value.contacts?.find((c) => c.wa_id === msg.from);
            void this.handleMessage(msg, contact?.profile?.name ?? null).catch((err: unknown) => log.error({ err }, 'Error procesando mensaje entrante'));
          }
        } else if (change.field === 'smb_message_echoes') {
          // Coexistencia: mensajes que el equipo envió desde la app WhatsApp Business.
          for (const echo of value.message_echoes ?? []) this.handleEcho(echo);
        } else if (change.field === 'history' || change.field === 'smb_app_state_sync') {
          log.debug({ field: change.field }, 'Sincronización de coexistencia recibida (ignorada)');
        }
      }
    }
  }

  private handleEcho(echo: WebhookEcho): void {
    if (wasSentByBot(echo.id) || conversations.hasExternalMessage(echo.id)) return;
    const conv = conversations.findOrCreate('whatsapp', echo.to, { phone: echo.to });
    conversations.addMessage(conv.id, {
      direction: 'out',
      author: 'agent',
      type: echo.type === 'image' ? 'image' : 'text',
      text: echo.text?.body ?? echo.image?.caption ?? `[${echo.type}]`,
      externalId: echo.id,
      meta: { source: 'whatsapp_business_app' },
    });
    if (settings.get('channels').whatsapp.pauseOnHumanReply) pauseForHuman(conv);
  }

  private async handleMessage(msg: WebhookMessage, name: string | null): Promise<void> {
    this.lastInbound.set(msg.from, msg.id);
    let type: MessageType = 'text';
    let text: string | null = null;
    let mediaId: string | null = null;
    let filename: string | null = null;

    switch (msg.type) {
      case 'text':
        text = msg.text?.body ?? '';
        break;
      case 'interactive':
        text = msg.interactive?.button_reply?.title ?? msg.interactive?.list_reply?.description ?? msg.interactive?.list_reply?.title ?? '';
        break;
      case 'button':
        text = msg.button?.text ?? '';
        break;
      case 'image':
        type = 'image';
        text = msg.image?.caption ?? null;
        mediaId = msg.image?.id ?? null;
        break;
      case 'audio':
        type = 'audio';
        mediaId = msg.audio?.id ?? null;
        break;
      case 'video':
        type = 'video';
        text = msg.video?.caption ?? null;
        break;
      case 'document':
        type = 'document';
        text = msg.document?.caption ?? null;
        mediaId = msg.document?.id ?? null;
        filename = msg.document?.filename ?? null;
        break;
      case 'sticker':
        type = 'sticker';
        break;
      case 'location':
        type = 'location';
        text = `[Ubicación compartida] ${msg.location?.name ?? ''} ${msg.location?.address ?? ''} (${msg.location?.latitude}, ${msg.location?.longitude})`.trim();
        break;
      case 'reaction':
        return; // Las reacciones no requieren respuesta.
      default:
        type = 'other';
    }

    const downloaded = mediaId ? await this.downloadMedia(mediaId).catch((err: unknown) => (log.warn({ err }, 'No se pudo descargar el archivo'), null)) : null;
    const media = downloaded ? { ...downloaded, filename } : null;
    await receive({
      channel: 'whatsapp',
      externalId: msg.from,
      phone: msg.from,
      name,
      type,
      text,
      media,
      externalMessageId: msg.id,
    });
  }
}

/** Pausa el bot en una conversación porque respondió un humano. */
export function pauseForHuman(conv: Conversation): void {
  const hours = settings.get('bot').handoff.pauseHours;
  conversations.setStatus(conv.id, 'human', { pausedUntil: hours > 0 ? new Date(Date.now() + hours * 3600_000).toISOString() : null });
}
