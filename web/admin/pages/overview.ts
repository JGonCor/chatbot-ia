import { api, h, pageHead, statusBadge } from '../lib.js';

interface Overview {
  stats: Record<string, number>;
  daily: { day: string; n: number }[];
  usage: { day: string; requests: number; input_tokens: number; output_tokens: number }[];
  channels: { whatsapp: { state: string; mode: string; detail?: string; account?: string | null } };
  checklist: { id: string; label: string; done: boolean }[];
}

const CHECK_LINKS: Record<string, string> = {
  business: '#/negocio',
  ai: '#/ia',
  catalog: '#/catalogo',
  channel: '#/canales',
  publicUrl: '#/canales',
};

export async function overviewPage(): Promise<HTMLElement> {
  const data = await api<Overview>('/api/admin/overview');
  const s = data.stats;
  const stat = (label: string, value: number | string, href?: string) =>
    h('a', { class: 'card stat', href: href ?? '#', style: { textDecoration: 'none', color: 'inherit' } }, h('span', { class: 'stat-value' }, String(value)), h('span', { class: 'stat-label' }, label));

  const pending = data.checklist.filter((c) => !c.done);
  const max = Math.max(1, ...data.daily.map((d) => d.n));
  const days: { day: string; n: number }[] = [];
  for (let i = 13; i >= 0; i--) {
    const day = new Date(Date.now() - i * 86400_000).toISOString().slice(0, 10);
    days.push({ day, n: data.daily.find((d) => d.day === day)?.n ?? 0 });
  }
  const tokens = data.usage.reduce((acc, u) => acc + u.input_tokens + u.output_tokens, 0);
  const requests = data.usage.reduce((acc, u) => acc + u.requests, 0);
  const wa = data.channels.whatsapp;

  return h(
    'div',
    null,
    pageHead('Inicio', 'Resumen de la actividad del asistente y pasos pendientes para dejarlo listo.'),
    pending.length
      ? h(
          'div',
          { class: 'card' },
          h('div', { class: 'card-head' }, h('div', null, h('h2', null, 'Configuración inicial'), h('p', null, `${data.checklist.length - pending.length} de ${data.checklist.length} pasos completados`))),
          h(
            'ul',
            { class: 'checklist' },
            ...data.checklist.map((c) =>
              h('li', null, h('span', { class: `badge ${c.done ? 'badge-success' : 'badge-warning'}` }, c.done ? '✓' : '•'), c.done ? c.label : h('a', { href: CHECK_LINKS[c.id] ?? '#' }, c.label)),
            ),
          ),
        )
      : null,
    h(
      'div',
      { class: 'grid grid-4', style: { marginTop: '16px' } },
      stat('Conversaciones activas hoy', s.activeToday ?? 0, '#/conversaciones'),
      stat('Mensajes hoy', s.messagesToday ?? 0, '#/conversaciones'),
      stat('Esperando a un humano', s.waitingHuman ?? 0, '#/conversaciones?status=human'),
      stat('Clientes potenciales nuevos', s.newLeads ?? 0, '#/leads'),
      stat('Conversaciones totales', s.conversations ?? 0, '#/conversaciones'),
      stat('Productos en catálogo', s.products ?? 0, '#/catalogo'),
      stat('Mensajes filtrados (7 días)', s.guardrailHits7d ?? 0, '#/registro'),
      stat('Derivaciones a asesor (7 días)', s.handoffs7d ?? 0, '#/registro'),
    ),
    h(
      'div',
      { class: 'grid grid-2', style: { marginTop: '16px' } },
      h(
        'div',
        { class: 'card' },
        h('div', { class: 'card-head' }, h('div', null, h('h2', null, 'Mensajes recibidos'), h('p', null, 'Últimos 14 días'))),
        h('div', { class: 'bars', role: 'img', 'aria-label': 'Mensajes por día' }, ...days.map((d) => h('div', { title: `${d.day}: ${d.n}`, style: { height: `${(d.n / max) * 100}%` } }))),
      ),
      h(
        'div',
        { class: 'card stack' },
        h('h2', null, 'Canales'),
        h('div', { class: 'row' }, h('strong', null, 'WhatsApp'), statusBadge(wa.state), h('span', { class: 'muted small' }, wa.mode === 'off' ? '' : `Modo: ${wa.mode}`)),
        wa.account ? h('div', { class: 'muted small' }, wa.account) : null,
        wa.detail ? h('div', { class: 'small' }, wa.detail) : null,
        h('div', { class: 'muted small' }, `Uso de IA (30 días): ${requests.toLocaleString('es')} solicitudes · ${tokens.toLocaleString('es')} tokens`),
        h('div', null, h('a', { class: 'btn btn-sm', href: '#/canales' }, 'Configurar canales')),
      ),
    ),
  );
}
