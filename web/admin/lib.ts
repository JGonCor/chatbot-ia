// Utilidades mínimas del panel: creación de elementos, API, avisos y modales.
// Nunca se usa innerHTML con datos de usuarios para evitar XSS.
import { icon, type IconName } from '../shared/icons.js';

export { icon, type IconName };

export type Child = Node | string | number | null | undefined | false | Child[];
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
  const t = h('div', { class: `toast ${kind === 'error' ? 'error' : ''}` }, icon(kind === 'error' ? 'alert-circle' : 'circle-check', 18), h('span', null, message));
  toastHost.appendChild(t);
  setTimeout(() => t.remove(), kind === 'error' ? 6000 : 3000);
}

export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** Ejecuta una acción mostrando el error si falla y deshabilitando el botón mientras tanto. */
export async function withBusy(btn: HTMLButtonElement | null, fn: () => Promise<void>): Promise<void> {
  const prev = btn ? Array.from(btn.childNodes) : [];
  const width = btn?.offsetWidth ?? 0;
  if (btn) {
    btn.disabled = true;
    btn.classList.add('is-busy');
    if (width) btn.style.minWidth = `${width}px`;
    btn.replaceChildren(icon('loader-2', 16), 'Procesando…');
  }
  try {
    await fn();
  } catch (err) {
    toast(errorMessage(err), 'error');
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.classList.remove('is-busy');
      btn.style.minWidth = '';
      btn.replaceChildren(...prev);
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
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') close();
  };
  const close = () => {
    if (!backdrop.isConnected) return;
    document.removeEventListener('keydown', onKey);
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
    h(
      'div',
      { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
      h('div', { class: 'modal-head' }, h('h2', null, title), h('button', { class: 'btn-icon', type: 'button', 'aria-label': 'Cerrar', onclick: close }, icon('x'))),
      h('div', { class: 'modal-body' }, content),
      h('div', { class: 'modal-foot' }, h('button', { class: 'btn', type: 'button', onclick: close }, actions.length ? 'Cancelar' : 'Cerrar'), ...buttons),
    ),
  );
  document.addEventListener('keydown', onKey);
  document.body.appendChild(backdrop);
  backdrop.querySelector<HTMLElement>('.modal-body input, .modal-body textarea, .modal-body select')?.focus();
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
  for (const part of text.split(/(https?:\/\/[^\s<>()]+)/g)) {
    if (/^https?:\/\//.test(part)) {
      const url = part.replace(/[.,;:!?*]+$/, '');
      frag.appendChild(h('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, url));
      if (part.length > url.length) frag.appendChild(document.createTextNode(part.slice(url.length)));
      continue;
    }
    for (const b of part.split(/(\*\*[^*]+\*\*|\*[^*\n]+\*)/g)) {
      if (/^\*\*[^*]+\*\*$/.test(b)) frag.appendChild(h('strong', null, b.slice(2, -2)));
      else if (/^\*[^*\n]+\*$/.test(b)) frag.appendChild(h('strong', null, b.slice(1, -1)));
      else if (b) frag.appendChild(document.createTextNode(b));
    }
  }
  return frag;
}

/** Botón con ícono y texto opcional. */
export function button(
  label: string | null,
  opts: { icon?: IconName; kind?: 'primary' | 'danger' | 'ghost'; size?: 'sm'; title?: string; disabled?: boolean; onClick?: (e: MouseEvent) => void } = {},
): HTMLButtonElement {
  const cls = ['btn', opts.kind ? `btn-${opts.kind}` : '', opts.size === 'sm' ? 'btn-sm' : '', label ? '' : 'btn-square'].filter(Boolean).join(' ');
  const btn = h('button', { class: cls, type: 'button', title: opts.title,'aria-label': label ? undefined : opts.title, disabled: opts.disabled }, opts.icon ? icon(opts.icon, opts.size === 'sm' ? 16 : 17) : null, label ? h('span', null, label) : null);
  if (opts.onClick) btn.addEventListener('click', opts.onClick);
  return btn;
}

/** Enlace con apariencia de botón. */
export function linkButton(label: string, href: string, opts: { icon?: IconName; kind?: 'primary'; size?: 'sm'; external?: boolean } = {}): HTMLAnchorElement {
  const cls = ['btn', opts.kind ? `btn-${opts.kind}` : '', opts.size === 'sm' ? 'btn-sm' : ''].filter(Boolean).join(' ');
  return h('a', { class: cls, href, target: opts.external ? '_blank' : undefined, rel: opts.external ? 'noopener' : undefined }, opts.icon ? icon(opts.icon, opts.size === 'sm' ? 16 : 17) : null, h('span', null, label));
}

export function copyButton(getText: () => string, label = 'Copiar'): HTMLButtonElement {
  const btn = button(label, { icon: 'copy', size: 'sm' });
  btn.addEventListener('click', () => {
    void navigator.clipboard.writeText(getText()).then(
      () => toast('Copiado al portapapeles'),
      () => toast('No se pudo copiar', 'error'),
    );
  });
  return btn;
}

/** Bloque de código con botón de copiar. */
export function codeBlock(text: string): HTMLElement {
  return h('div', { class: 'code-block' }, h('code', null, text), copyButton(() => text));
}

export function pageHead(title: string, description?: string, ...actions: Child[]): HTMLElement {
  return h('header', { class: 'page-head' }, h('div', { class: 'page-title' }, h('h1', null, title), description ? h('p', null, description) : null), actions.length ? h('div', { class: 'page-actions' }, ...actions) : null);
}

/** Encabezado de tarjeta con ícono, título, descripción y acciones. */
export function cardHead(title: string, description?: string | null, ...actions: Child[]): HTMLElement {
  return h('div', { class: 'card-head' }, h('div', null, h('h2', null, title), description ? h('p', null, description) : null), actions.length ? h('div', { class: 'row' }, ...actions) : null);
}

/** Estado vacío con ícono. */
export function emptyState(iconName: IconName, title: string, text?: string, ...actions: Child[]): HTMLElement {
  return h('div', { class: 'empty' }, h('div', { class: 'empty-icon' }, icon(iconName, 22)), h('strong', null, title), text ? h('p', null, text) : null, actions.length ? h('div', { class: 'row', style: { justifyContent: 'center', marginTop: '12px' } }, ...actions) : null);
}

/** Aviso con ícono. */
export function alertBox(kind: 'info' | 'warning' | 'danger' | 'success', ...children: Child[]): HTMLElement {
  const ic: Record<string, IconName> = { info: 'info-circle', warning: 'alert-triangle', danger: 'alert-circle', success: 'circle-check' };
  return h('div', { class: `alert alert-${kind}`, role: kind === 'danger' ? 'alert' : undefined }, icon(ic[kind]!, 18), h('div', null, ...children));
}

export function statusBadge(state: string): HTMLElement {
  const map: Record<string, [string, string]> = {
    connected: ['badge-success', 'Conectado'],
    ready: ['badge-success', 'Activo'],
    qr: ['badge-warning', 'Esperando vinculación'],
    pairing: ['badge-warning', 'Esperando código'],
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

/** Iniciales para avatares. */
export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? '') + (parts.length > 1 ? (parts.at(-1)?.[0] ?? '') : '')).toUpperCase() || '?';
}

/** Agrega varios hijos (ignora null/false). */
export function add(parent: Node, ...children: Child[]): void {
  append(parent, children);
}
