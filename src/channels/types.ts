import type { ChannelHandler } from '../bot/engine.js';
import type { ChannelStatus } from '../events.js';
import type { WhatsAppMode } from '../settings/schema.js';

export interface WhatsAppAdapter extends ChannelHandler {
  readonly mode: Exclude<WhatsAppMode, 'off'>;
  start(): Promise<void>;
  stop(): Promise<void>;
  status(): ChannelStatus;
  /** Cierra la sesión vinculada (solo QR). */
  logout?(): Promise<void>;
}

/** Formatea opciones rápidas como lista numerada para canales sin botones. */
export function numberedOptions(text: string, options: string[] | undefined): string {
  if (!options?.length) return text;
  return `${text}\n\n${options.map((o, i) => `*${i + 1}.* ${o}`).join('\n')}\n\n_Responde con el número de la opción._`;
}

/** Convierte **negrita** Markdown al formato *negrita* de WhatsApp. */
export function toWhatsAppFormat(text: string): string {
  return text
    .replace(/\*\*(.+?)\*\*/g, '*$1*')
    .replace(/__(.+?)__/g, '_$1_')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g, '$1: $2');
}
