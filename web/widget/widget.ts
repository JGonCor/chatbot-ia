/**
 * Widget de chat incrustable.
 *
 *   <script src="https://TU-SERVIDOR/widget.js" data-key="pk_..." async></script>
 *
 * Opciones (atributos data-*):
 *   data-key       Clave pública del widget (obligatoria).
 *   data-mode      "floating" (botón flotante, por defecto) o "inline" (dentro de un contenedor).
 *   data-target    Selector del contenedor para el modo inline (ej: "#chat").
 *   data-open      "true" para abrirlo al cargar.
 *   data-color     Color principal (sobrescribe el del panel).
 *   data-position  "right" o "left".
 *   data-name      Nombre del visitante si ya lo conoces (ej: usuario logueado).
 */

interface WidgetConfig {
  title: string;
  subtitle: string;
  primaryColor: string;
  position: 'right' | 'left';
  avatarUrl: string;
  launcherLabel: string;
  openOnLoad: boolean;
  welcomeMessage: string;
  quickReplies: string[];
  businessName: string;
}

interface ChatMessage {
  id: number;
  from: 'user' | 'bot' | 'agent';
  type: string;
  text: string | null;
  mediaUrl: string | null;
  quickReplies: string[];
  createdAt: string;
}

declare global {
  interface Window {
    CHATBOT_KEY?: string;
    ChatbotIA?: { open: () => void; close: () => void; toggle: () => void; send: (text: string) => void };
  }
}

(() => {
  const script = (document.currentScript as HTMLScriptElement | null) ?? document.querySelector<HTMLScriptElement>('script[src*="widget.js"]');
  if (!script) return;
  const base = new URL(script.src, location.href).origin;
  const ds = script.dataset;
  const key = ds.key || window.CHATBOT_KEY || '';
  const mode = ds.mode === 'inline' ? 'inline' : 'floating';
  if (!key) {
    console.warn('[ChatbotIA] Falta data-key en el script del widget.');
    return;
  }
  if (window.ChatbotIA && mode === 'floating') return; // ya cargado

  const STORAGE = `chatbot-ia:${key}`;
  const store = {
    get(k: string): string | null {
      try {
        return localStorage.getItem(`${STORAGE}:${k}`);
      } catch {
        return null;
      }
    },
    set(k: string, v: string): void {
      try {
        localStorage.setItem(`${STORAGE}:${k}`, v);
      } catch {
        /* almacenamiento bloqueado */
      }
    },
  };
  const randomId = () => {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  };
  let visitorId = store.get('visitor');
  if (!visitorId) {
    visitorId = `v_${randomId()}`;
    store.set('visitor', visitorId);
  }

  const api = async <T>(path: string, init?: RequestInit): Promise<T> => {
    const url = new URL(`/api/widget${path}`, base);
    url.searchParams.set('key', key);
    const res = await fetch(url, { ...init, headers: { 'Content-Type': 'application/json' }, credentials: 'omit' });
    const data = (await res.json()) as T & { error?: string };
    if (!res.ok) throw new Error(data.error ?? `Error ${res.status}`);
    return data;
  };

  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text) e.textContent = text;
    return e;
  };

  /** Convierte texto en nodos seguros con enlaces y negrita. */
  const rich = (text: string): DocumentFragment => {
    const frag = document.createDocumentFragment();
    for (const part of text.split(/(https?:\/\/[^\s<>()]+)/g)) {
      if (/^https?:\/\//.test(part)) {
        const url = part.replace(/[.,;:!?*]+$/, '');
        const a = el('a', '', url);
        a.href = url;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        frag.appendChild(a);
        const trailing = part.slice(url.length);
        if (trailing) frag.appendChild(document.createTextNode(trailing));
        continue;
      }
      for (const b of part.split(/(\*\*[^*]+\*\*|\*[^*\n]+\*)/g)) {
        if (/^\*\*[^*]+\*\*$/.test(b)) frag.appendChild(el('strong', '', b.slice(2, -2)));
        else if (/^\*[^*\n]+\*$/.test(b)) frag.appendChild(el('strong', '', b.slice(1, -1)));
        else if (b) frag.appendChild(document.createTextNode(b));
      }
    }
    return frag;
  };

  const CSS = (c: WidgetConfig, inline: boolean) => `
    :host { all: initial; }
    * { box-sizing: border-box; font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif; }
    .wrap { position: fixed; bottom: 20px; ${c.position === 'left' ? 'left' : 'right'}: 20px; z-index: 2147483000; display: flex; flex-direction: column; align-items: ${c.position === 'left' ? 'flex-start' : 'flex-end'}; gap: 12px; }
    .wrap.inline { position: static; height: 100%; align-items: stretch; }
    .launcher-row { display: flex; align-items: center; gap: 10px; ${c.position === 'left' ? 'flex-direction: row-reverse;' : ''} }
    .bubble { background: #fff; color: #1b1e2b; padding: 8px 14px; border-radius: 18px; box-shadow: 0 4px 18px rgba(0,0,0,.14); font-size: 14px; cursor: pointer; border: 0; max-width: 220px; }
    .launcher { width: 60px; height: 60px; border-radius: 50%; border: 0; cursor: pointer; background: ${c.primaryColor}; color: #fff; box-shadow: 0 6px 22px rgba(0,0,0,.22); display: grid; place-items: center; transition: transform .15s; }
    .launcher:hover { transform: scale(1.05); }
    .launcher svg { width: 28px; height: 28px; }
    .panel { width: 380px; height: min(620px, calc(100vh - 110px)); background: var(--bg); color: var(--text); border-radius: 18px; box-shadow: 0 12px 48px rgba(0,0,0,.25); display: none; flex-direction: column; overflow: hidden; }
    .panel.open { display: flex; }
    .inline .panel { display: flex; width: 100%; height: 100%; border-radius: ${inline ? '16px' : '18px'}; box-shadow: none; border: 1px solid var(--border); }
    .panel { --bg: #ffffff; --text: #1b1e2b; --muted: #6b7185; --bot: #f1f3f8; --border: #e4e7ef; }
    @media (prefers-color-scheme: dark) { .panel { --bg: #171a24; --text: #eceef5; --muted: #9aa0b5; --bot: #232737; --border: #2c3144; } }
    .head { background: ${c.primaryColor}; color: #fff; padding: 14px 16px; display: flex; align-items: center; gap: 12px; }
    .avatar { width: 38px; height: 38px; border-radius: 50%; background: rgba(255,255,255,.2); display: grid; place-items: center; overflow: hidden; flex-shrink: 0; font-size: 18px; }
    .avatar img { width: 100%; height: 100%; object-fit: cover; }
    .title { font-weight: 650; font-size: 15px; line-height: 1.2; }
    .subtitle { font-size: 12.5px; opacity: .85; }
    .close { margin-left: auto; background: none; border: 0; color: #fff; cursor: pointer; font-size: 22px; line-height: 1; padding: 4px 8px; border-radius: 8px; }
    .close:hover { background: rgba(255,255,255,.15); }
    .msgs { flex: 1; overflow-y: auto; padding: 16px; display: flex; flex-direction: column; gap: 8px; }
    .msg { max-width: 82%; padding: 9px 13px; border-radius: 16px; font-size: 14px; line-height: 1.45; white-space: pre-wrap; word-wrap: break-word; }
    .msg.bot, .msg.agent { align-self: flex-start; background: var(--bot); color: var(--text); border-bottom-left-radius: 5px; }
    .msg.user { align-self: flex-end; background: ${c.primaryColor}; color: #fff; border-bottom-right-radius: 5px; }
    .msg a { color: inherit; text-decoration: underline; }
    .msg img { display: block; max-width: 100%; border-radius: 10px; margin-bottom: 6px; }
    .who { font-size: 11px; color: var(--muted); margin: 4px 4px -4px; }
    .qrs { display: flex; flex-wrap: wrap; gap: 6px; align-self: flex-start; max-width: 100%; }
    .qr { border: 1.5px solid ${c.primaryColor}; color: ${c.primaryColor}; background: transparent; padding: 6px 12px; border-radius: 999px; cursor: pointer; font-size: 13px; }
    .qr:hover { background: ${c.primaryColor}; color: #fff; }
    .typing { align-self: flex-start; background: var(--bot); border-radius: 16px; padding: 12px 14px; display: flex; gap: 4px; }
    .typing span { width: 7px; height: 7px; border-radius: 50%; background: var(--muted); animation: blink 1.2s infinite; }
    .typing span:nth-child(2) { animation-delay: .2s; } .typing span:nth-child(3) { animation-delay: .4s; }
    @keyframes blink { 0%, 80%, 100% { opacity: .3 } 40% { opacity: 1 } }
    @media (prefers-reduced-motion: reduce) { .typing span { animation: none; } .launcher { transition: none; } }
    form { display: flex; gap: 8px; padding: 12px; border-top: 1px solid var(--border); background: var(--bg); }
    textarea { flex: 1; resize: none; border: 1px solid var(--border); border-radius: 12px; padding: 10px 12px; font-size: 14px; height: 42px; max-height: 120px; background: var(--bg); color: var(--text); outline: none; }
    textarea:focus { border-color: ${c.primaryColor}; }
    .send { width: 42px; height: 42px; border-radius: 12px; border: 0; background: ${c.primaryColor}; color: #fff; cursor: pointer; display: grid; place-items: center; flex-shrink: 0; }
    .send:disabled { opacity: .5; cursor: default; }
    .send svg { width: 20px; height: 20px; }
    .error { color: #c4314b; font-size: 12.5px; text-align: center; padding: 4px; }
    .brand { text-align: center; font-size: 11px; color: var(--muted); padding: 0 0 8px; }
    @media (max-width: 480px) {
      .wrap:not(.inline) .panel.open { position: fixed; inset: 0; width: 100%; height: 100%; border-radius: 0; }
      .wrap:not(.inline):has(.panel.open) .launcher-row { display: none; }
    }
  `;

  const ICON_CHAT = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/></svg>';
  const ICON_SEND = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 2 11 13"/><path d="M22 2 15 22l-4-9-9-4 20-7z"/></svg>';

  async function init(): Promise<void> {
    let config: WidgetConfig;
    try {
      config = await api<WidgetConfig>('/config');
    } catch (err) {
      console.warn('[ChatbotIA]', (err as Error).message);
      return;
    }
    if (ds.color && /^#[0-9a-f]{6}$/i.test(ds.color)) config.primaryColor = ds.color;
    if (ds.position === 'left' || ds.position === 'right') config.position = ds.position;

    const inline = mode === 'inline';
    const host = el('div');
    host.setAttribute('data-chatbot-ia', '');
    if (inline) {
      const target = ds.target ? document.querySelector(ds.target) : null;
      (target ?? document.body).appendChild(host);
      host.style.display = 'block';
      host.style.height = '100%';
    } else {
      document.body.appendChild(host);
    }
    const root = host.attachShadow({ mode: 'open' });
    const style = el('style');
    style.textContent = CSS(config, inline);
    root.appendChild(style);

    const wrap = el('div', `wrap ${inline ? 'inline' : ''}`);
    const panel = el('div', 'panel');
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', config.title);

    // Encabezado
    const head = el('div', 'head');
    const avatar = el('div', 'avatar');
    if (config.avatarUrl) {
      const img = el('img');
      img.src = config.avatarUrl;
      img.alt = '';
      avatar.appendChild(img);
    } else avatar.textContent = '💬';
    const titles = el('div');
    titles.append(el('div', 'title', config.title), el('div', 'subtitle', config.subtitle));
    head.append(avatar, titles);
    if (!inline) {
      const close = el('button', 'close', '×');
      close.type = 'button';
      close.setAttribute('aria-label', 'Cerrar chat');
      close.addEventListener('click', () => toggle(false));
      head.appendChild(close);
    }

    const msgs = el('div', 'msgs');
    msgs.setAttribute('aria-live', 'polite');
    const form = el('form');
    const input = el('textarea');
    input.placeholder = 'Escribe tu mensaje…';
    input.setAttribute('aria-label', 'Mensaje');
    input.maxLength = 2000;
    input.rows = 1;
    const send = el('button', 'send');
    send.type = 'submit';
    send.setAttribute('aria-label', 'Enviar');
    send.innerHTML = ICON_SEND; // ícono estático, sin datos de usuario
    form.append(input, send);
    panel.append(head, msgs, form);

    // Lanzador flotante
    const launcherRow = el('div', 'launcher-row');
    const launcher = el('button', 'launcher');
    launcher.type = 'button';
    launcher.setAttribute('aria-label', `Abrir chat con ${config.title}`);
    launcher.innerHTML = ICON_CHAT; // ícono estático
    launcher.addEventListener('click', () => toggle());
    if (config.launcherLabel && !store.get('bubble-closed')) {
      const bubble = el('button', 'bubble', config.launcherLabel);
      bubble.type = 'button';
      bubble.addEventListener('click', () => toggle(true));
      launcherRow.appendChild(bubble);
    }
    launcherRow.appendChild(launcher);
    wrap.appendChild(panel);
    if (!inline) wrap.appendChild(launcherRow);
    root.appendChild(wrap);

    // --- Estado ---
    let lastId = 0;
    let loaded = false;
    let open = false;
    let sending = false;
    let poll: number | undefined;
    const shown = new Set<number>();

    const scroll = () => (msgs.scrollTop = msgs.scrollHeight);
    const clearQuickReplies = () => msgs.querySelectorAll('.qrs').forEach((q) => q.remove());

    const renderQuickReplies = (options: string[]) => {
      if (!options.length) return;
      const box = el('div', 'qrs');
      for (const o of options) {
        const b = el('button', 'qr', o);
        b.type = 'button';
        b.addEventListener('click', () => void sendText(o));
        box.appendChild(b);
      }
      msgs.appendChild(box);
    };

    const addMessage = (m: Pick<ChatMessage, 'from' | 'text' | 'mediaUrl' | 'quickReplies'> & { id?: number }) => {
      if (m.id) {
        if (shown.has(m.id)) return;
        shown.add(m.id);
        lastId = Math.max(lastId, m.id);
      }
      clearQuickReplies();
      if (m.from === 'agent') msgs.appendChild(el('div', 'who', 'Asesor'));
      const bubble = el('div', `msg ${m.from}`);
      if (m.mediaUrl) {
        const img = el('img');
        img.src = new URL(m.mediaUrl, base).href;
        img.alt = m.text ?? 'Imagen';
        img.loading = 'lazy';
        img.addEventListener('load', scroll);
        bubble.appendChild(img);
      }
      if (m.text) bubble.appendChild(rich(m.text));
      msgs.appendChild(bubble);
      renderQuickReplies(m.quickReplies ?? []);
      scroll();
    };

    const typing = el('div', 'typing');
    typing.append(el('span'), el('span'), el('span'));
    typing.setAttribute('aria-label', 'Escribiendo');

    const loadHistory = async () => {
      if (loaded) return;
      loaded = true;
      try {
        const { messages } = await api<{ messages: ChatMessage[] }>(`/messages?visitorId=${encodeURIComponent(visitorId!)}`);
        if (messages.length === 0) {
          addMessage({ from: 'bot', text: config.welcomeMessage, mediaUrl: null, quickReplies: config.quickReplies });
        } else messages.forEach(addMessage);
      } catch (err) {
        msgs.appendChild(el('div', 'error', (err as Error).message));
      }
    };

    const fetchNew = async () => {
      if (!open && !inline) return;
      try {
        const { messages } = await api<{ messages: ChatMessage[] }>(`/messages?visitorId=${encodeURIComponent(visitorId!)}&after=${lastId}`);
        messages.filter((m) => m.from !== 'user').forEach(addMessage);
        messages.filter((m) => m.from === 'user').forEach((m) => shown.add(m.id));
      } catch {
        /* reintenta en el siguiente ciclo */
      }
    };

    const sendText = async (raw: string) => {
      const text = raw.trim();
      if (!text || sending) return;
      sending = true;
      send.disabled = true;
      input.value = '';
      addMessage({ from: 'user', text, mediaUrl: null, quickReplies: [] });
      msgs.appendChild(typing);
      scroll();
      try {
        const { messages } = await api<{ messages: ChatMessage[] }>('/messages', {
          method: 'POST',
          body: JSON.stringify({ visitorId, text, name: ds.name || undefined, page: location.href.slice(0, 500) }),
        });
        typing.remove();
        messages.forEach(addMessage);
      } catch (err) {
        typing.remove();
        msgs.appendChild(el('div', 'error', (err as Error).message || 'No se pudo enviar. Intenta de nuevo.'));
        scroll();
      } finally {
        sending = false;
        send.disabled = false;
        input.focus();
      }
    };

    form.addEventListener('submit', (e) => {
      e.preventDefault();
      void sendText(input.value);
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        void sendText(input.value);
      }
    });
    input.addEventListener('input', () => {
      input.style.height = '42px';
      input.style.height = `${Math.min(120, input.scrollHeight)}px`;
    });

    function toggle(force?: boolean): void {
      open = force ?? !open;
      panel.classList.toggle('open', open);
      launcher.setAttribute('aria-expanded', String(open));
      if (open) {
        store.set('bubble-closed', '1');
        launcherRow.querySelector('.bubble')?.remove();
        void loadHistory().then(() => {
          scroll();
          input.focus();
        });
        poll = window.setInterval(() => void fetchNew(), 5000);
      } else {
        window.clearInterval(poll);
        launcher.focus();
      }
    }

    root.addEventListener('keydown', (e) => {
      if ((e as KeyboardEvent).key === 'Escape' && open && !inline) toggle(false);
    });

    if (inline) {
      open = true;
      void loadHistory();
      poll = window.setInterval(() => void fetchNew(), 5000);
    } else {
      window.ChatbotIA = { open: () => toggle(true), close: () => toggle(false), toggle: () => toggle(), send: (t: string) => { toggle(true); void sendText(t); } };
      if (ds.open === 'true' || config.openOnLoad) toggle(true);
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => void init());
  else void init();
})();

export {};
