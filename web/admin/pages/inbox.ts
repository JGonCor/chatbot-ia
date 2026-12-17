import { add, alertBox, api, button, clear, confirmDialog, emptyState, formatDate, h, icon, initials, pageHead, richText, statusBadge, toast, withBusy, type IconName } from '../lib.js';
import { isAdmin, onLeave, onStream } from '../state.js';

export interface Msg {
  id: number;
  direction: 'in' | 'out';
  author: 'user' | 'bot' | 'agent' | 'system';
  type: string;
  text: string | null;
  media_url: string | null;
  meta: string | null;
  created_at: string;
}

interface Conv {
  id: number;
  channel: string;
  external_id: string;
  name: string | null;
  phone: string | null;
  status: 'bot' | 'human' | 'closed';
  paused_until: string | null;
  assigned_advisor: string | null;
  unread: number;
  last_message_at: string | null;
  last_message_preview: string | null;
}

const CHANNEL_LABEL: Record<string, string> = { whatsapp: 'WhatsApp', web: 'Chat web', test: 'Prueba' };
const CHANNEL_ICON: Record<string, IconName> = { whatsapp: 'brand-whatsapp', web: 'world', test: 'flask' };
const channelIcon = (c: string) => icon(CHANNEL_ICON[c] ?? 'message-circle', 14);
const displayName = (c: Conv) => c.name || (c.phone ? `+${c.phone.replace(/\D/g, '')}` : `Visitante ${c.external_id.slice(-6)}`);

export function renderMessage(m: Msg): HTMLElement {
  const cls = m.direction === 'in' ? 'in' : m.author === 'agent' ? 'out agent' : 'out';
  let quickReplies: string[] = [];
  try {
    quickReplies = m.meta ? ((JSON.parse(m.meta) as { quickReplies?: string[] }).quickReplies ?? []) : [];
  } catch {
    quickReplies = [];
  }
  let docName: string | null = null;
  try {
    docName = m.meta ? ((JSON.parse(m.meta) as { document?: { name?: string } }).document?.name ?? null) : null;
  } catch {
    docName = null;
  }
  const media =
    m.media_url && m.type === 'image'
      ? h('img', { src: m.media_url, alt: 'Imagen', loading: 'lazy' })
      : m.media_url && m.type === 'audio'
        ? h('audio', { src: m.media_url, controls: true, preload: 'none' })
        : m.media_url
          ? h('a', { class: 'file', href: m.media_url, target: '_blank', rel: 'noopener' }, icon('paperclip', 15), docName ?? `Archivo (${m.type})`)
          : null;
  const who = m.direction === 'out' ? (m.author === 'agent' ? 'Asesor' : 'Bot') : '';
  return h(
    'div',
    { class: `msg ${cls}` },
    media,
    m.text ? richText(m.text) : !media ? h('em', null, `[${m.type}]`) : null,
    quickReplies.length ? h('div', { class: 'qr' }, ...quickReplies.map((q) => h('span', null, q))) : null,
    h('div', { class: 'time' }, `${who ? `${who} · ` : ''}${formatDate(m.created_at)}`),
  );
}

export async function inboxPage(params: URLSearchParams): Promise<HTMLElement> {
  let filter = params.get('status') ?? '';
  let query = '';
  let selected: number | null = params.get('id') ? Number(params.get('id')) : null;
  let lastMessageId = 0;

  const placeholder = () => h('div', { class: 'thread-empty' }, emptyState('messages', 'Selecciona una conversación', 'Aquí verás los mensajes y podrás responder como asesor.'));
  const listBox = h('div', { class: 'inbox-items' });
  const threadBox = h('div', { class: 'thread' }, placeholder());

  const loadList = async () => {
    const qs = new URLSearchParams();
    if (filter === 'mine') qs.set('mine', '1');
    else if (filter) qs.set('status', filter);
    if (query) qs.set('q', query);
    const { items } = await api<{ items: Conv[] }>(`/api/admin/conversations?${qs}`);
    clear(listBox);
    if (items.length === 0) {
      listBox.appendChild(
        filter === 'mine' && !query
          ? emptyState('user', 'Nada asignado a ti', 'Se muestran las conversaciones derivadas a un asesor ligado a tu usuario (Negocio, Asesores humanos) o con tu mismo nombre.')
          : query || filter
          ? emptyState('search', 'Sin resultados', 'Prueba con otro filtro o búsqueda.')
          : emptyState('inbox', 'Aún no hay conversaciones', 'Cuando un cliente escriba por WhatsApp o por el chat web aparecerá aquí.'),
      );
    }
    for (const c of items) {
      listBox.appendChild(
        h(
          'button',
          { class: `conv-item ${c.id === selected ? 'active' : ''}`, type: 'button', onclick: () => void openThread(c.id) },
          h('div', { class: 'conv-avatar' }, h('span', { class: 'avatar lg' }, initials(c.name || 'V')), h('span', { class: `channel ${c.channel}`, title: CHANNEL_LABEL[c.channel] ?? c.channel }, channelIcon(c.channel))),
          h(
            'div',
            { class: 'body' },
            h('div', { class: 'name' }, h('span', null, displayName(c)), h('span', { class: 'spacer' }), h('span', { class: 'muted small nowrap', style: { fontWeight: '400' } }, formatDate(c.last_message_at))),
            h('div', { class: 'preview' }, c.last_message_preview ?? ''),
            h('div', { class: 'meta' }, statusBadge(c.status), h('span', { class: 'spacer' }), c.unread ? h('span', { class: 'count', 'aria-label': `${c.unread} sin leer` }, String(c.unread)) : null),
          ),
        ),
      );
    }
  };

  const openThread = async (id: number) => {
    selected = id;
    history.replaceState(null, '', `#/conversaciones?id=${id}${filter ? `&status=${filter}` : ''}`);
    const { conversation: c, messages } = await api<{ conversation: Conv; messages: Msg[] }>(`/api/admin/conversations/${id}`);
    lastMessageId = messages.at(-1)?.id ?? 0;
    void api(`/api/admin/conversations/${id}/read`, { method: 'POST' }).then(loadList);

    const msgBox = h('div', { class: 'messages' }, ...messages.map(renderMessage));
    const input = h('textarea', { 'aria-label': 'Mensaje', rows: 1 });
    const sendBtn = button('Enviar', { icon: 'send', kind: 'primary' });
    const send = () =>
      withBusy(sendBtn, async () => {
        const text = input.value.trim();
        if (!text) return;
        await api(`/api/admin/conversations/${id}/messages`, { body: { text } });
        input.value = '';
        await refreshThread();
      });
    sendBtn.addEventListener('click', () => void send());
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        void send();
      }
    });

    const setStatus = (status: string) => async () => {
      await api(`/api/admin/conversations/${id}/status`, { body: { status } });
      toast(status === 'bot' ? 'El bot vuelve a responder en esta conversación' : status === 'human' ? 'Bot en pausa: atiendes tú' : 'Conversación cerrada');
      await refreshThread();
      await loadList();
    };

    // Cabecera, aviso de pausa y texto de ayuda dependen del estado de la conversación.
    // Se vuelven a pintar cada vez que el estado cambia (pausa del bot, derivación a un
    // asesor, reactivación), sin recargar la página ni perder lo que el asesor está escribiendo.
    const headBox = h('div', { class: 'thread-head' });
    const noticeBox = h('div');
    let painted = '';
    const paint = (conv: Conv) => {
      const signature = `${conv.status}|${conv.paused_until ?? ''}|${conv.assigned_advisor ?? ''}|${conv.name ?? ''}`;
      if (signature === painted) return;
      painted = signature;
      const details = [CHANNEL_LABEL[conv.channel] ?? conv.channel, conv.phone && conv.name ? `+${conv.phone.replace(/\D/g, '')}` : null, conv.assigned_advisor ? `Asesor: ${conv.assigned_advisor}` : null].filter(Boolean).join(' · ');
      headBox.replaceChildren(
        ...[
          h('span', { class: 'avatar lg' }, initials(conv.name || 'V')),
          h('div', { class: 'who' }, h('strong', null, displayName(conv)), h('span', null, channelIcon(conv.channel), details)),
          h('span', { class: 'spacer' }),
          statusBadge(conv.status),
          conv.status !== 'bot'
            ? button('Reactivar bot', { icon: 'player-play', size: 'sm', onClick: setStatus('bot') })
            : button('Pausar bot', { icon: 'player-pause', size: 'sm', onClick: setStatus('human') }),
          conv.status !== 'closed' ? button('Cerrar', { icon: 'archive', size: 'sm', onClick: setStatus('closed') }) : null,
          isAdmin()
            ? button(null, {
                icon: 'trash',
                size: 'sm',
                kind: 'danger',
                title: 'Eliminar conversación',
                onClick: async () => {
                  if (!(await confirmDialog('Se borrará la conversación y todos sus mensajes.', 'Eliminar'))) return;
                  await api(`/api/admin/conversations/${id}`, { method: 'DELETE' });
                  selected = null;
                  threadBox.replaceChildren(placeholder());
                  await loadList();
                },
              })
            : null,
        ].filter((n): n is HTMLElement => !!n),
      );
      noticeBox.replaceChildren(
        ...(conv.status === 'human'
          ? [h('div', { style: { padding: '12px 16px 0', background: 'var(--chat-bg)' } }, alertBox('warning', conv.paused_until ? `El bot está en pausa hasta ${formatDate(conv.paused_until)}. Responde tú o reactívalo.` : 'El bot está en pausa en esta conversación. Responde tú o reactívalo.'))]
          : []),
      );
      input.placeholder = conv.status === 'bot' ? 'Responde como asesor (el bot se pausará en este chat)' : 'Escribe tu respuesta';
    };

    const refreshThread = async () => {
      if (selected !== id) return;
      const { conversation: freshConv, messages: fresh } = await api<{ conversation: Conv; messages: Msg[] }>(`/api/admin/conversations/${id}?after=${lastMessageId}`);
      paint(freshConv);
      for (const m of fresh) msgBox.appendChild(renderMessage(m));
      if (fresh.length) {
        lastMessageId = fresh.at(-1)!.id;
        msgBox.scrollTop = msgBox.scrollHeight;
      }
    };
    (threadBox as HTMLElement & { refresh?: () => Promise<void> }).refresh = refreshThread;

    paint(c);
    clear(threadBox);
    add(threadBox, headBox, noticeBox, msgBox, h('div', { class: 'composer' }, input, sendBtn));
    msgBox.scrollTop = msgBox.scrollHeight;
    await loadList();
  };

  const search = h('input', { type: 'search', placeholder: 'Buscar por nombre, teléfono o texto', 'aria-label': 'Buscar conversaciones' });
  let t: number | undefined;
  search.addEventListener('input', () => {
    clearTimeout(t);
    t = window.setTimeout(() => {
      query = search.value.trim();
      void loadList();
    }, 300);
  });
  const filterSel = h(
    'select',
    { 'aria-label': 'Estado' },
    ...[
      ['', 'Todas las conversaciones'],
      ['bot', 'Atendidas por el bot'],
      ['human', 'Atendidas por un asesor'],
      ['mine', 'Asignadas a mí'],
      ['closed', 'Cerradas'],
    ].map(([v, l]) => h('option', { value: v, selected: v === filter }, l)),
  );
  filterSel.addEventListener('change', () => {
    filter = filterSel.value;
    void loadList();
  });

  onLeave(
    onStream((event, data) => {
      if (event === 'message' || event === 'conversation') {
        void loadList();
        const d = data as { conversationId: number };
        if (selected && d.conversationId === selected) void (threadBox as HTMLElement & { refresh?: () => Promise<void> }).refresh?.();
      }
    }),
  );

  await loadList();
  if (selected) void openThread(selected);

  return h(
    'div',
    null,
    pageHead('Conversaciones', 'Lo que conversa el bot en tiempo real. Responde como asesor o retoma el control de un chat.'),
    h('div', { class: 'card inbox' }, h('div', { class: 'inbox-list' }, h('div', { class: 'inbox-filters' }, h('div', { class: 'input-icon' }, icon('search', 16), search), filterSel), listBox), threadBox),
  );
}
