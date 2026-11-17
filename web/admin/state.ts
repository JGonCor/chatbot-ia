export interface User {
  id: number;
  email: string;
  name: string;
  role: 'admin' | 'agent';
}

export const state: { user: User | null } = { user: null };

export const isAdmin = () => state.user?.role === 'admin';

type Listener = (event: string, data: unknown) => void;
const listeners = new Set<Listener>();
let source: EventSource | null = null;

/** Conexión en tiempo real con el servidor (mensajes nuevos, estado de canales). */
export function connectStream(): void {
  if (source) return;
  source = new EventSource('/api/admin/stream');
  for (const ev of ['message', 'conversation', 'channel']) {
    source.addEventListener(ev, (e) => {
      const data = JSON.parse((e as MessageEvent<string>).data) as unknown;
      listeners.forEach((l) => l(ev, data));
    });
  }
  source.onerror = () => {
    // EventSource reintenta solo; si la sesión expiró, el siguiente fetch redirige al login.
  };
}

export function disconnectStream(): void {
  source?.close();
  source = null;
}

export function onStream(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Se ejecuta al salir de una página (para limpiar intervalos y suscripciones). */
let cleanups: (() => void)[] = [];
export function onLeave(fn: () => void): void {
  cleanups.push(fn);
}
export function runLeave(): void {
  cleanups.forEach((fn) => fn());
  cleanups = [];
}
