import { registerChannel } from '../bot/engine.js';
import { bus, type ChannelStatus } from '../events.js';
import { childLogger } from '../logger.js';
import { settings } from '../settings/store.js';
import type { WhatsAppAdapter } from './types.js';
import { WhatsAppCloudAdapter } from './whatsapp-cloud.js';
import { WhatsAppQrAdapter } from './whatsapp-qr.js';

const log = childLogger('channels');

class ChannelManager {
  private whatsapp: WhatsAppAdapter | null = null;
  private whatsappKey = '';
  private whatsappStatus: ChannelStatus = { state: 'disabled', updatedAt: new Date().toISOString() };
  private applying: Promise<void> = Promise.resolve();

  init(): void {
    // La web y la consola de pruebas guardan los mensajes; el widget los recoge por HTTP.
    registerChannel('web', { deliver: async (_conv, items) => items.map(() => null) });
    registerChannel('test', { deliver: async (_conv, items) => items.map(() => null) });
    registerChannel('whatsapp', {
      deliver: async (conv, items) => {
        if (!this.whatsapp) throw new Error('WhatsApp no está activo');
        return this.whatsapp.deliver(conv, items);
      },
      typing: async (conv) => this.whatsapp?.typing?.(conv),
    });
    settings.on('change', (key: string) => {
      if (key === 'channels') void this.apply();
    });
    void this.apply();
  }

  private setStatus(s: ChannelStatus): void {
    this.whatsappStatus = s;
    bus.emitEvent('channel', { channel: 'whatsapp', status: s });
  }

  /** Aplica la configuración de canales (arranca, detiene o cambia el modo de WhatsApp). */
  apply(force = false): Promise<void> {
    this.applying = this.applying.then(async () => {
      const wa = settings.get('channels').whatsapp;
      const key = JSON.stringify([wa.mode, wa.cloud.phoneNumberId, wa.cloud.accessToken, wa.cloud.graphVersion, wa.cloud.appSecret]);
      if (!force && key === this.whatsappKey) return;
      this.whatsappKey = key;
      if (this.whatsapp) {
        log.info({ mode: this.whatsapp.mode }, 'Deteniendo WhatsApp');
        await this.whatsapp.stop().catch(() => undefined);
        this.whatsapp = null;
      }
      if (wa.mode === 'off') {
        this.setStatus({ state: 'disabled', detail: 'WhatsApp desactivado', updatedAt: new Date().toISOString() });
        return;
      }
      log.info({ mode: wa.mode }, 'Iniciando WhatsApp');
      const adapter: WhatsAppAdapter =
        wa.mode === 'qr' ? new WhatsAppQrAdapter((s) => this.setStatus(s)) : new WhatsAppCloudAdapter(wa.mode, wa.cloud, (s) => this.setStatus(s));
      this.whatsapp = adapter;
      // El arranque por QR puede tardar: no bloquea al resto del servidor.
      void adapter.start().catch((err: unknown) => {
        log.error({ err }, 'Error al iniciar WhatsApp');
        this.setStatus({ state: 'error', detail: String(err), updatedAt: new Date().toISOString() });
      });
    });
    return this.applying;
  }

  status(): { whatsapp: ChannelStatus & { mode: string } } {
    return { whatsapp: { ...this.whatsappStatus, mode: settings.get('channels').whatsapp.mode } };
  }

  /** Pide el código de 8 caracteres para vincular un número (solo modo dispositivo vinculado). */
  async requestPairingCode(phone: string): Promise<{ code: string; expiresAt: string }> {
    if (!(this.whatsapp instanceof WhatsAppQrAdapter)) throw new Error('El código de vinculación solo existe en el modo «Dispositivo vinculado». Guarda ese modo primero.');
    return this.whatsapp.requestPairingCode(phone);
  }

  cloudAdapter(): WhatsAppCloudAdapter | null {
    return this.whatsapp instanceof WhatsAppCloudAdapter ? this.whatsapp : null;
  }

  async restartWhatsApp(): Promise<void> {
    await this.apply(true);
  }

  async logoutWhatsApp(): Promise<void> {
    if (this.whatsapp?.logout) await this.whatsapp.logout();
    await this.apply(true);
  }

  async shutdown(): Promise<void> {
    await this.whatsapp?.stop().catch(() => undefined);
  }
}

export const channels = new ChannelManager();
