import { getContentType, isJidBroadcast, isJidGroup, isJidNewsletter, isLidUser, isPnUser, jidNormalizedUser, normalizeMessageContent, type WAMessage, type WAMessageKey } from 'baileys';
import type { MessageType } from '../conversations/repository.js';

/** Tipo de archivo que se descarga de WhatsApp para entenderlo. */
export type MediaKind = 'image' | 'audio' | 'video' | 'document' | 'sticker';

export interface ParsedMessage {
  type: MessageType;
  text: string | null;
  media: { kind: MediaKind; mimeType: string; filename: string | null; size: number | null } | null;
}

/** Chats que el bot nunca atiende: grupos, estados, listas de difusión y canales. */
export function isIgnoredJid(jid: string | null | undefined): boolean {
  if (!jid) return true;
  return !!(isJidGroup(jid) || isJidBroadcast(jid) || isJidNewsletter(jid) || jid === 'status@broadcast');
}

/**
 * Identificador estable del chat. WhatsApp ahora puede entregar un identificador anónimo
 * (@lid) en vez del número; si viene el número en `remoteJidAlt`, se prefiere el número
 * para que la conversación no se duplique y el asesor vea el teléfono.
 */
export function chatJid(key: Pick<WAMessageKey, 'remoteJid' | 'remoteJidAlt'>): string | null {
  const primary = key.remoteJid ? jidNormalizedUser(key.remoteJid) : null;
  const alt = key.remoteJidAlt ? jidNormalizedUser(key.remoteJidAlt) : null;
  if (primary && isLidUser(primary) && alt && isPnUser(alt)) return alt;
  return primary || alt;
}

/** Número de teléfono (solo dígitos) si el identificador lo incluye. */
export function phoneFromJid(jid: string | null | undefined): string | null {
  if (!jid || !isPnUser(jid)) return null;
  const user = jid.split('@')[0]!.split(':')[0]!;
  return /^\d{6,15}$/.test(user) ? user : null;
}

/** Normaliza el número para el código de vinculación: solo dígitos con indicativo. */
export function normalizePairingPhone(raw: string): string {
  const digits = raw.replace(/\D/g, '').replace(/^00/, '');
  if (digits.length < 8 || digits.length > 15) {
    throw new Error('Escribe el número completo con el indicativo del país, solo dígitos (ej: 573001234567).');
  }
  return digits;
}

/** Muestra el código de 8 caracteres como WhatsApp lo pide: ABCD-EFGH. */
export function formatPairingCode(code: string): string {
  const c = code.replace(/[^0-9A-Za-z]/g, '').toUpperCase();
  return c.length === 8 ? `${c.slice(0, 4)}-${c.slice(4)}` : c;
}

const num = (v: unknown): number | null => {
  if (v === null || v === undefined) return null;
  const n = typeof v === 'number' ? v : Number(String(v));
  return Number.isFinite(n) ? n : null;
};

/** Convierte un mensaje de Baileys en el formato del bot. Devuelve null si no requiere respuesta. */
export function parseMessage(msg: Pick<WAMessage, 'message'>): ParsedMessage | null {
  const content = normalizeMessageContent(msg.message);
  if (!content) return null;
  const kind = getContentType(content);
  switch (kind) {
    case 'conversation':
      return { type: 'text', text: content.conversation ?? '', media: null };
    case 'extendedTextMessage':
      return { type: 'text', text: content.extendedTextMessage?.text ?? '', media: null };
    case 'imageMessage': {
      const m = content.imageMessage!;
      return { type: 'image', text: m.caption || null, media: { kind: 'image', mimeType: m.mimetype || 'image/jpeg', filename: null, size: num(m.fileLength) } };
    }
    case 'audioMessage': {
      const m = content.audioMessage!;
      return { type: 'audio', text: null, media: { kind: 'audio', mimeType: m.mimetype || 'audio/ogg; codecs=opus', filename: null, size: num(m.fileLength) } };
    }
    case 'videoMessage': {
      const m = content.videoMessage!;
      return { type: 'video', text: m.caption || null, media: { kind: 'video', mimeType: m.mimetype || 'video/mp4', filename: null, size: num(m.fileLength) } };
    }
    case 'documentMessage':
    case 'documentWithCaptionMessage': {
      const m = kind === 'documentMessage' ? content.documentMessage! : content.documentWithCaptionMessage?.message?.documentMessage;
      if (!m) return null;
      return {
        type: 'document',
        text: m.caption || null,
        media: { kind: 'document', mimeType: m.mimetype || 'application/octet-stream', filename: m.fileName || m.title || null, size: num(m.fileLength) },
      };
    }
    case 'stickerMessage': {
      const m = content.stickerMessage!;
      return { type: 'sticker', text: null, media: { kind: 'sticker', mimeType: m.mimetype || 'image/webp', filename: null, size: num(m.fileLength) } };
    }
    case 'locationMessage':
    case 'liveLocationMessage': {
      const m = content.locationMessage ?? content.liveLocationMessage;
      const label = content.locationMessage ? [content.locationMessage.name, content.locationMessage.address].filter(Boolean).join(' ') : '';
      return { type: 'location', text: `[Ubicación compartida] ${label} (${m?.degreesLatitude}, ${m?.degreesLongitude})`.replace(/\s+/g, ' ').trim(), media: null };
    }
    case 'contactMessage':
      return { type: 'other', text: `[Contacto compartido] ${content.contactMessage?.displayName ?? ''}`.trim(), media: null };
    case 'buttonsResponseMessage':
      return { type: 'text', text: content.buttonsResponseMessage?.selectedDisplayText ?? '', media: null };
    case 'listResponseMessage':
      return { type: 'text', text: content.listResponseMessage?.title ?? '', media: null };
    case 'templateButtonReplyMessage':
      return { type: 'text', text: content.templateButtonReplyMessage?.selectedDisplayText ?? '', media: null };
    // Reacciones, ediciones, borrados, encuestas y avisos del sistema no requieren respuesta.
    case 'reactionMessage':
    case 'protocolMessage':
    case 'senderKeyDistributionMessage':
    case 'pollUpdateMessage':
    case 'messageContextInfo':
    case undefined:
      return null;
    default:
      return { type: 'other', text: null, media: null };
  }
}
