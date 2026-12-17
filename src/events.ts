import { EventEmitter } from 'node:events';

/** Bus interno de eventos para notificar al panel en tiempo real (SSE). */
export interface BusEvents {
  message: { conversationId: number; messageId: number };
  conversation: { conversationId: number };
  channel: { channel: string; status: ChannelStatus };
}

export interface ChannelStatus {
  state: 'disabled' | 'starting' | 'qr' | 'pairing' | 'connected' | 'disconnected' | 'error' | 'ready';
  detail?: string;
  qr?: string | null;
  /** Código de 8 caracteres para vincular con el número (modo dispositivo vinculado). */
  pairingCode?: string | null;
  pairingPhone?: string | null;
  pairingExpiresAt?: string | null;
  account?: string | null;
  updatedAt: string;
}

class TypedBus extends EventEmitter {
  emitEvent<K extends keyof BusEvents>(event: K, payload: BusEvents[K]): void {
    this.emit(event, payload);
  }
  onEvent<K extends keyof BusEvents>(event: K, listener: (payload: BusEvents[K]) => void): () => void {
    this.on(event, listener);
    return () => this.off(event, listener);
  }
}

export const bus = new TypedBus();
bus.setMaxListeners(200);
