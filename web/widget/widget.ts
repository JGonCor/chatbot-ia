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

import chevronDownIcon from 'tabler:chevron-down';
import headsetIcon from 'tabler:headset';
import chatbotIcon from 'tabler:message-chatbot';
import microphoneIcon from 'tabler:microphone';
import paperclipIcon from 'tabler:paperclip';
import stopIcon from 'tabler:player-stop';
import sendIcon from 'tabler:send-2';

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

  /** Envía un archivo (multipart) al servidor del bot. */
  const apiForm = async <T>(path: string, form: FormData): Promise<T> => {
    const url = new URL(`/api/widget${path}`, base);
    url.searchParams.set('key', key);
    const res = await fetch(url, { method: 'POST', body: form, credentials: 'omit' });
    const data = (await res.json().catch(() => ({}))) as T & { error?: string };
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

  /** Texto legible sobre el color principal (blanco o casi negro según el contraste). */
  const onColor = (hex: string): string => {
    const m = /^#?([0-9a-f]{6})$/i.exec(hex);
    if (!m) return '#ffffff';
    const n = parseInt(m[1]!, 16);
    const lin = (v: number) => {
      const c = v / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    };
    const L = 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
    return L > 0.45 ? '#18181b' : '#ffffff';
  };

  const CSS = (c: WidgetConfig, inline: boolean) => {
    const accent = c.primaryColor;
    const ink = onColor(accent);
    const side = c.position === 'left' ? 'left' : 'right';
    return `
    :host { all: initial; }
    * { box-sizing: border-box; font-family: ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', sans-serif; -webkit-font-smoothing: antialiased; }
    svg { display: block; flex-shrink: 0; }
    .wrap { position: fixed; bottom: 20px; ${side}: 20px; z-index: 2147483000; display: flex; flex-direction: column; align-items: ${side === 'left' ? 'flex-start' : 'flex-end'}; gap: 14px; }
    .wrap.inline { position: static; height: 100%; align-items: stretch; }
    .launcher-row { display: flex; align-items: center; gap: 12px; ${side === 'left' ? 'flex-direction: row-reverse;' : ''} }
    .bubble { background: #fff; color: #18181b; padding: 10px 14px; border-radius: 12px; box-shadow: 0 1px 2px rgba(0,0,0,.06), 0 8px 24px rgba(0,0,0,.12); font-size: 14px; line-height: 1.4; cursor: pointer; border: 1px solid #e4e4e7; max-width: 240px; text-align: left; }
    .launcher { width: 56px; height: 56px; border-radius: 50%; border: 0; cursor: pointer; background: ${accent}; color: ${ink}; box-shadow: 0 2px 6px rgba(0,0,0,.12), 0 10px 28px rgba(0,0,0,.18); display: grid; place-items: center; transition: transform .15s ease; }
    .launcher:hover { transform: translateY(-1px); }
    .launcher:focus-visible, .qr:focus-visible, .send:focus-visible, .close:focus-visible, .bubble:focus-visible { outline: 2px solid ${accent}; outline-offset: 2px; }
    .launcher .ic-close { display: none; }
    .launcher[aria-expanded="true"] .ic-open { display: none; }
    .launcher[aria-expanded="true"] .ic-close { display: block; }
    .panel { --bg: #ffffff; --surface: #f4f4f5; --text: #18181b; --muted: #71717a; --bot: #f4f4f5; --border: #e4e4e7; width: 380px; height: min(640px, calc(100vh - 110px)); background: var(--bg); color: var(--text); border-radius: 16px; border: 1px solid var(--border); box-shadow: 0 2px 8px rgba(0,0,0,.06), 0 24px 64px rgba(0,0,0,.18); display: none; flex-direction: column; overflow: hidden; }
    @media (prefers-color-scheme: dark) { .panel { --bg: #111113; --surface: #18181b; --text: #fafafa; --muted: #a1a1aa; --bot: #1f1f23; --border: #27272a; } }
    .panel.open { display: flex; animation: rise .18s ease; }
    @keyframes rise { from { opacity: 0; transform: translateY(8px); } }
    .inline .panel { display: flex; width: 100%; height: 100%; border-radius: ${inline ? '14px' : '16px'}; box-shadow: none; animation: none; }
    .head { padding: 14px 14px 14px 16px; display: flex; align-items: center; gap: 12px; border-bottom: 1px solid var(--border); background: var(--bg); }
    .avatar { width: 38px; height: 38px; border-radius: 50%; background: ${accent}; color: ${ink}; display: grid; place-items: center; overflow: hidden; flex-shrink: 0; position: relative; }
    .avatar img { width: 100%; height: 100%; object-fit: cover; }
    .head-text { min-width: 0; }
    .title { font-weight: 600; font-size: 15px; line-height: 1.25; letter-spacing: -.01em; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .subtitle { font-size: 12.5px; color: var(--muted); display: flex; align-items: center; gap: 6px; }
    .subtitle::before { content: ''; width: 7px; height: 7px; border-radius: 50%; background: #22c55e; flex-shrink: 0; }
    .close { margin-left: auto; background: none; border: 0; color: var(--muted); cursor: pointer; padding: 6px; border-radius: 8px; display: grid; place-items: center; }
    .close:hover { background: var(--surface); color: var(--text); }
    .msgs { flex: 1; overflow-y: auto; padding: 18px 16px; display: flex; flex-direction: column; gap: 6px; scroll-behavior: smooth; }
    .msg { max-width: 82%; padding: 9px 13px; border-radius: 14px; font-size: 14px; line-height: 1.5; white-space: pre-wrap; word-wrap: break-word; }
    .msg.bot, .msg.agent { align-self: flex-start; background: var(--bot); color: var(--text); border-bottom-left-radius: 4px; }
    .msg.user { align-self: flex-end; background: ${accent}; color: ${ink}; border-bottom-right-radius: 4px; margin-top: 4px; }
    .msg a { color: inherit; text-decoration: underline; text-underline-offset: 2px; }
    .msg img { display: block; max-width: 100%; border-radius: 10px; margin-bottom: 6px; }
    .msg audio { display: block; width: 240px; max-width: 100%; height: 40px; margin-bottom: 6px; }
    .who { font-size: 11.5px; color: var(--muted); margin: 8px 2px 0; display: flex; align-items: center; gap: 5px; }
    .qrs { display: flex; flex-wrap: wrap; gap: 6px; align-self: flex-start; max-width: 100%; margin-top: 4px; }
    .qr { border: 1px solid var(--border); color: var(--text); background: var(--bg); padding: 7px 12px; border-radius: 999px; cursor: pointer; font-size: 13px; line-height: 1.2; transition: border-color .12s, background .12s; }
    .qr:hover { border-color: ${accent}; background: var(--surface); }
    .typing { align-self: flex-start; background: var(--bot); border-radius: 14px; border-bottom-left-radius: 4px; padding: 13px 14px; display: flex; gap: 4px; }
    .typing span { width: 6px; height: 6px; border-radius: 50%; background: var(--muted); animation: blink 1.2s infinite; }
    .typing span:nth-child(2) { animation-delay: .2s; } .typing span:nth-child(3) { animation-delay: .4s; }
    @keyframes blink { 0%, 80%, 100% { opacity: .3 } 40% { opacity: 1 } }
    @media (prefers-reduced-motion: reduce) { .typing span, .panel.open { animation: none; } .launcher { transition: none; } }
    form { display: flex; gap: 8px; padding: 12px; border-top: 1px solid var(--border); background: var(--bg); align-items: flex-end; }
    textarea { flex: 1; resize: none; border: 1px solid var(--border); border-radius: 12px; padding: 10px 12px; font-size: 14px; line-height: 1.4; height: 42px; max-height: 120px; background: var(--bg); color: var(--text); outline: none; transition: border-color .12s; }
    textarea::placeholder { color: var(--muted); }
    textarea:focus { border-color: ${accent}; }
    .send { width: 42px; height: 42px; border-radius: 12px; border: 0; background: ${accent}; color: ${ink}; cursor: pointer; display: grid; place-items: center; flex-shrink: 0; }
    .send:disabled { opacity: .45; cursor: default; }
    .tool { width: 34px; height: 42px; border-radius: 10px; border: 0; background: none; color: var(--muted); cursor: pointer; display: grid; place-items: center; flex-shrink: 0; }
    .tool:hover { color: var(--text); background: var(--surface); }
    .tool:disabled { opacity: .45; cursor: default; }
    .tool:focus-visible { outline: 2px solid ${accent}; outline-offset: 2px; }
    .tool.rec { color: #dc2626; animation: blink 1.2s infinite; }
    .rec-time { font-size: 12.5px; color: #dc2626; align-self: center; min-width: 34px; }
    .file-chip { display: inline-flex; align-items: center; gap: 6px; font-weight: 500; }
    .file-chip svg { opacity: .85; }
    .error { color: #dc2626; font-size: 12.5px; text-align: center; padding: 6px; }
    @media (max-width: 480px) {
      .wrap:not(.inline) .panel.open { position: fixed; inset: 0; width: 100%; height: 100%; border-radius: 0; border: 0; }
      .wrap:not(.inline):has(.panel.open) .launcher-row { display: none; }
    }
  `;
  };

  const svg = (body: string, size: number, stroke = 1.75) =>
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${body}</svg>`;
  const ICON_CHAT = svg(chatbotIcon, 26);
  const ICON_DOWN = svg(chevronDownIcon, 26);
  const ICON_SEND = svg(sendIcon, 20);
  const ICON_AVATAR = svg(chatbotIcon, 21);
  const ICON_CLOSE = svg(chevronDownIcon, 20, 2);
  const ICON_AGENT = svg(headsetIcon, 13);
  const ICON_CLIP = svg(paperclipIcon, 20);
  const ICON_MIC = svg(microphoneIcon, 20);
  const ICON_STOP = svg(stopIcon, 20);
  const ICON_CLIP_SM = svg(paperclipIcon, 15);
  const ICON_MIC_SM = svg(microphoneIcon, 15);
  const ACCEPT = 'image/jpeg,image/png,image/webp,image/gif,audio/*,application/pdf,.pdf,.docx,.xlsx,.txt,.csv';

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
    } else avatar.innerHTML = ICON_AVATAR; // ícono estático
    const titles = el('div', 'head-text');
    titles.append(el('div', 'title', config.title), el('div', 'subtitle', config.subtitle));
    head.append(avatar, titles);
    if (!inline) {
      const close = el('button', 'close');
      close.innerHTML = ICON_CLOSE; // ícono estático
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
    // Adjuntar foto o archivo.
    const fileInput = el('input');
    fileInput.type = 'file';
    fileInput.accept = ACCEPT;
    fileInput.hidden = true;
    const attach = el('button', 'tool');
    attach.type = 'button';
    attach.setAttribute('aria-label', 'Adjuntar foto o archivo');
    attach.title = 'Adjuntar foto o archivo';
    attach.innerHTML = ICON_CLIP; // ícono estático
    // Nota de voz (solo si el navegador puede grabar).
    const canRecord = typeof MediaRecorder !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;
    const mic = el('button', 'tool');
    mic.type = 'button';
    mic.setAttribute('aria-label', 'Grabar nota de voz');
    mic.title = 'Grabar nota de voz';
    mic.innerHTML = ICON_MIC; // ícono estático
    const recTime = el('span', 'rec-time');
    recTime.hidden = true;
    form.append(attach, fileInput, input, recTime);
    if (canRecord) form.append(mic);
    form.append(send);
    panel.append(head, msgs, form);

    // Lanzador flotante
    const launcherRow = el('div', 'launcher-row');
    const launcher = el('button', 'launcher');
    launcher.type = 'button';
    launcher.setAttribute('aria-label', `Abrir chat con ${config.title}`);
    launcher.innerHTML = `<span class="ic-open">${ICON_CHAT}</span><span class="ic-close">${ICON_DOWN}</span>`; // íconos estáticos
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

    const addMessage = (m: Pick<ChatMessage, 'from' | 'text' | 'mediaUrl' | 'quickReplies'> & { id?: number; type?: string }) => {
      if (m.id) {
        if (shown.has(m.id)) return;
        shown.add(m.id);
        lastId = Math.max(lastId, m.id);
      }
      clearQuickReplies();
      if (m.from === 'agent') {
        const who = el('div', 'who');
        who.innerHTML = ICON_AGENT; // ícono estático
        who.appendChild(document.createTextNode('Asesor'));
        msgs.appendChild(who);
      }
      const bubble = el('div', `msg ${m.from}`);
      if (m.mediaUrl && m.type === 'audio') {
        const audio = el('audio');
        audio.controls = true;
        audio.preload = 'none';
        audio.src = new URL(m.mediaUrl, base).href;
        bubble.appendChild(audio);
      } else if (m.mediaUrl) {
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

    /** Burbuja del visitante para una foto, nota de voz o archivo. */
    const addUserFile = (file: File, text: string) => {
      clearQuickReplies();
      const bubble = el('div', 'msg user');
      if (file.type.startsWith('image/')) {
        const img = el('img');
        img.src = URL.createObjectURL(file);
        img.alt = 'Imagen enviada';
        img.addEventListener('load', scroll);
        bubble.appendChild(img);
      } else {
        const chip = el('span', 'file-chip');
        chip.innerHTML = file.type.startsWith('audio/') ? ICON_MIC_SM : ICON_CLIP_SM; // ícono estático
        chip.appendChild(document.createTextNode(file.type.startsWith('audio/') ? 'Nota de voz' : file.name));
        bubble.appendChild(chip);
      }
      if (text) bubble.appendChild(rich(`\n${text}`));
      msgs.appendChild(bubble);
      scroll();
    };

    const setBusy = (busy: boolean) => {
      sending = busy;
      send.disabled = busy;
      attach.disabled = busy;
      mic.disabled = busy && !recorder;
    };

    const sendFile = async (file: File) => {
      if (sending) return;
      if (file.size > 10 * 1024 * 1024) {
        msgs.appendChild(el('div', 'error', 'El archivo es demasiado grande (máximo 10 MB).'));
        scroll();
        return;
      }
      const text = file.type.startsWith('audio/') ? '' : input.value.trim();
      setBusy(true);
      if (text) input.value = '';
      addUserFile(file, text);
      msgs.appendChild(typing);
      scroll();
      try {
        const formData = new FormData();
        formData.append('visitorId', visitorId!);
        if (text) formData.append('text', text);
        if (ds.name) formData.append('name', ds.name);
        formData.append('file', file, file.name);
        const { messages } = await apiForm<{ messages: ChatMessage[] }>('/messages/upload', formData);
        typing.remove();
        messages.forEach(addMessage);
      } catch (err) {
        typing.remove();
        msgs.appendChild(el('div', 'error', (err as Error).message || 'No se pudo enviar. Intenta de nuevo.'));
        scroll();
      } finally {
        setBusy(false);
      }
    };

    attach.addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', () => {
      const file = fileInput.files?.[0];
      fileInput.value = '';
      if (file) void sendFile(file);
    });

    // --- Grabación de notas de voz ---
    let recorder: MediaRecorder | null = null;
    let recTimer: number | undefined;
    const stopRecording = () => recorder?.state === 'recording' && recorder.stop();
    mic.addEventListener('click', () => {
      if (recorder) {
        stopRecording();
        return;
      }
      void navigator.mediaDevices
        .getUserMedia({ audio: true })
        .then((stream) => {
          const type = ['audio/ogg;codecs=opus', 'audio/webm;codecs=opus', 'audio/mp4'].find((t) => MediaRecorder.isTypeSupported(t));
          const rec = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
          const chunks: Blob[] = [];
          const started = Date.now();
          recorder = rec;
          rec.addEventListener('dataavailable', (e) => e.data.size && chunks.push(e.data));
          rec.addEventListener('stop', () => {
            stream.getTracks().forEach((t) => t.stop());
            window.clearInterval(recTimer);
            recorder = null;
            mic.classList.remove('rec');
            mic.innerHTML = ICON_MIC; // ícono estático
            mic.setAttribute('aria-label', 'Grabar nota de voz');
            recTime.hidden = true;
            input.hidden = false;
            const mime = (rec.mimeType || 'audio/webm').split(';')[0]!;
            const blob = new Blob(chunks, { type: mime });
            if (Date.now() - started < 800 || blob.size === 0) return; // toque accidental
            const ext = mime.includes('ogg') ? 'ogg' : mime.includes('mp4') ? 'm4a' : 'webm';
            void sendFile(new File([blob], `nota-de-voz.${ext}`, { type: mime }));
          });
          rec.start();
          mic.classList.add('rec');
          mic.innerHTML = ICON_STOP; // ícono estático
          mic.setAttribute('aria-label', 'Detener y enviar nota de voz');
          input.hidden = true;
          recTime.hidden = false;
          recTime.textContent = '0:00';
          recTimer = window.setInterval(() => {
            const s = Math.floor((Date.now() - started) / 1000);
            recTime.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
            if (s >= 120) stopRecording(); // máximo 2 minutos
          }, 500);
        })
        .catch(() => {
          msgs.appendChild(el('div', 'error', 'No se pudo usar el micrófono. Revisa los permisos del navegador.'));
          scroll();
        });
    });

    const sendText = async (raw: string) => {
      const text = raw.trim();
      if (!text || sending) return;
      setBusy(true);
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
        setBusy(false);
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
