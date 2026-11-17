// Utilidades mínimas del panel: creación de elementos, API, avisos y modales.
// Nunca se usa innerHTML con datos de usuarios para evitar XSS.

type Child = Node | string | number | null | undefined | false | Child[];
type Attrs = Record<string, unknown> | null | undefined;

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs?: Attrs, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs ?? {})) {
    if (value === undefined || value === null || value === false) continue;
    if (key.startsWith('on') && typeof value === 'function') {
      el.addEventListener(key.slice(2).toLowerCase(), value as EventListener);
    } else if (key === 'class') {
      el.className = String(value);
    } else if (key === 'style' && typeof value === 'object') {
      Object.assign(el.style, value);
    } else if (key === 'dataset' && typeof value === 'object') {
      Object.assign(el.dataset, value);
    } else if (key in el && key !== 'list' && key !== 'form') {
      (el as unknown as Record<string, unknown>)[key] = value;
    } else {
      el.setAttribute(key, value === true ? '' : String(value));
    }
  }
  append(el, children);
  return el;
}

export function append(parent: Node, children: Child[]): void {
  for (const c of children.flat(Infinity as 1) as Child[]) {
    if (c === null || c === undefined || c === false) continue;
    parent.appendChild(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

export function clear(el: Element): void {
  while (el.firstChild) el.removeChild(el.firstChild);
}

// ------------------------------------------------------------------ API
export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

let onUnauthorized: () => void = () => undefined;
export function setUnauthorizedHandler(fn: () => void): void {
  onUnauthorized = fn;
}

export async function api<T = unknown>(path: string, opts: { method?: string; body?: unknown; form?: FormData } = {}): Promise<T> {
  const headers: Record<string, string> = { 'X-Requested-With': 'chatbot-admin' };
  let body: BodyInit | undefined;
  if (opts.form) body = opts.form;
  else if (opts.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(opts.body);
  }
  const res = await fetch(path, { method: opts.method ?? (body ? 'POST' : 'GET'), headers, body, credentials: 'same-origin' });
  const isJson = res.headers.get('content-type')?.includes('application/json');
  const data = isJson ? await res.json() : await res.text();
  if (res.status === 401 && !path.startsWith('/api/auth/login')) onUnauthorized();
  if (!res.ok) throw new ApiError((data as { error?: string })?.error ?? `Error ${res.status}`, res.status);
  return data as T;
}

// ------------------------------------------------------------------ Avisos
let toastHost: HTMLElement | null = null;
export function toast(message: string, kind: 'ok' | 'error' = 'ok'): void {
  if (!toastHost) {
    toastHost = h('div', { class: 'toasts', role: 'status', 'aria-live': 'polite' });
    document.body.appendChild(toastHost);
  }
  const t = h('div', { class: `toast ${kind === 'error' ? 'error' : ''}` }, message);
  toastHost.appendChild(t);
  setTimeout(() => t.remove(), kind === 'error' ? 6000 : 3000);
}

export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** Ejecuta una acción mostrando el error si falla y deshabilitando el botón mientras tanto. */
export async function withBusy(btn: HTMLButtonElement | null, fn: () => Promise<void>): Promise<void> {
  const prev = btn?.textContent;
  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Procesando…';
  }
  try {
    await fn();
  } catch (err) {
    toast(errorMessage(err), 'error');
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = prev ?? '';
    }
  }
}

// ------------------------------------------------------------------ Modal
export function modal(
  title: string,
  content: Node,
  actions: { label: string; kind?: 'primary' | 'danger'; onClick: (close: () => void, btn: HTMLButtonElement) => void | Promise<void> }[] = [],
  onClose?: () => void,
): () => void {
  const close = () => {
    if (!backdrop.isConnected) return;
    backdrop.remove();
    onClose?.();
  };
  const buttons = actions.map((a) => {
    const btn = h('button', { class: `btn ${a.kind === 'primary' ? 'btn-primary' : a.kind === 'danger' ? 'btn-danger' : ''}`, type: 'button' }, a.label);
    btn.addEventListener('click', () => void withBusy(btn, async () => a.onClick(close, btn)));
    return btn;
  });
  const backdrop = h(
    'div',
    { class: 'modal-backdrop', onclick: (e: Event) => e.target === backdrop && close() },
    h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': title }, h('h2', null, title), content, h('div', { class: 'form-actions', style: { position: 'static', background: 'none' } }, h('button', { class: 'btn', type: 'button', onclick: close }, 'Cancelar'), ...buttons)),
  );
  document.body.appendChild(backdrop);
  backdrop.querySelector<HTMLElement>('input, textarea, select')?.focus();
  return close;
}

export function confirmDialog(message: string, label = 'Confirmar'): Promise<boolean> {
  return new Promise((resolve) => {
    let confirmed = false;
    modal(
      '¿Estás seguro?',
      h('p', null, message),
      [
        {
          label,
          kind: 'danger',
          onClick: (close) => {
            confirmed = true;
            close();
          },
        },
      ],
      () => resolve(confirmed),
    );
  });
}

// ------------------------------------------------------------------ Formato
export function formatDate(iso: string | null | undefined, withTime = true): string {
  if (!iso) return '';
  const d = new Date(iso);
  const today = new Date().toDateString() === d.toDateString();
  if (today && withTime) return d.toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' });
  return d.toLocaleString('es', withTime ? { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' } : { day: '2-digit', month: 'short', year: 'numeric' });
}

/** Texto con enlaces clicables y *negrita* sin usar innerHTML. */
export function richText(text: string): DocumentFragment {
  const frag = document.createDocumentFragment();
  const parts = text.split(/(https?:\/\/[^\s<>()]+)/g);
  for (const part of parts) {
    if (/^https?:\/\//.test(part)) {
      frag.appendChild(h('a', { href: part, target: '_blank', rel: 'noopener noreferrer' }, part));
      continue;
    }
    const bolds = part.split(/(\*\*[^*]+\*\*|\*[^*\n]+\*)/g);
    for (const b of bolds) {
      if (/^\*\*[^*]+\*\*$/.test(b)) frag.appendChild(h('strong', null, b.slice(2, -2)));
      else if (/^\*[^*\n]+\*$/.test(b)) frag.appendChild(h('strong', null, b.slice(1, -1)));
      else if (b) frag.appendChild(document.createTextNode(b));
    }
  }
  return frag;
}

export function copyButton(getText: () => string, label = 'Copiar'): HTMLButtonElement {
  const btn = h('button', { class: 'btn btn-sm', type: 'button' }, label);
  btn.addEventListener('click', () => {
    void navigator.clipboard.writeText(getText()).then(
      () => toast('Copiado al portapapeles'),
      () => toast('No se pudo copiar', 'error'),
    );
  });
  return btn;
}

export function pageHead(title: string, description?: string, ...actions: Child[]): HTMLElement {
  return h('div', { class: 'page-head' }, h('div', null, h('h1', null, title), description ? h('p', null, description) : null), actions.length ? h('div', { class: 'row' }, ...actions) : null);
}

export function statusBadge(state: string): HTMLElement {
  const map: Record<string, [string, string]> = {
    connected: ['badge-success', 'Conectado'],
    ready: ['badge-success', 'Activo'],
    qr: ['badge-warning', 'Esperando QR'],
    starting: ['badge-warning', 'Iniciando'],
    disconnected: ['badge-danger', 'Desconectado'],
    error: ['badge-danger', 'Error'],
    disabled: ['', 'Desactivado'],
    bot: ['badge-primary', 'Bot'],
    human: ['badge-warning', 'Humano'],
    closed: ['', 'Cerrada'],
    new: ['badge-primary', 'Nuevo'],
    contacted: ['badge-warning', 'Contactado'],
    won: ['badge-success', 'Ganado'],
    lost: ['badge-danger', 'Perdido'],
  };
  const [cls, label] = map[state] ?? ['', state];
  return h('span', { class: `badge ${cls}` }, h('span', { class: 'dot' }), label);
}

/** Agrega varios hijos (ignora null/false). */
export function add(parent: Node, ...children: Child[]): void {
  append(parent, children);
}
