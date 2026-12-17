import { api, cardHead, h, icon, linkButton, pageHead, statusBadge, type IconName } from '../lib.js';

interface Overview {
  stats: Record<string, number>;
  daily: { day: string; n: number }[];
  usage: { day: string; requests: number; input_tokens: number; output_tokens: number }[];
  channels: { whatsapp: { state: string; mode: string; detail?: string; account?: string | null } };
  checklist: { id: string; label: string; done: boolean; hint?: string }[];
}

const CHECK_LINKS: Record<string, string> = {
  business: '#/negocio',
  ai: '#/ia',
  catalog: '#/catalogo',
  channel: '#/canales',
  publicUrl: '#/canales',
};

const MODE_LABEL: Record<string, string> = { off: 'Desactivado', qr: 'Código QR', cloud: 'API oficial', coexistence: 'Coexistencia' };

/** Escala "bonita" para el eje Y (1, 2, 5, 10, 20, 50…). */
function niceMax(n: number): number {
  if (n <= 4) return 4;
  const pow = 10 ** Math.floor(Math.log10(n));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * pow >= n) return m * pow;
  return 10 * pow;
}

function barChart(days: { day: string; n: number }[]): HTMLElement {
  const max = niceMax(Math.max(0, ...days.map((d) => d.n)));
  const fmt = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString('es', { day: 'numeric', month: 'short' });
  const total = days.reduce((a, d) => a + d.n, 0);
  return h(
    'div',
    null,
    h(
      'div',
      { class: 'chart' },
      h('div', { class: 'chart-y', 'aria-hidden': 'true' }, h('span', null, max.toLocaleString('es')), h('span', null, (max / 2).toLocaleString('es')), h('span', null, '0')),
      h(
        'div',
        { class: 'chart-plot', role: 'img', 'aria-label': `Mensajes recibidos por día en los últimos 14 días: ${total} en total` },
        ...days.map((d) =>
          h(
            'div',
            { class: `chart-bar ${d.n === 0 ? 'zero' : ''}`, tabindex: '0', 'aria-label': `${fmt(d.day)}: ${d.n} mensajes` },
            h('span', { style: { height: `${(d.n / max) * 100}%` } }, h('span', { class: 'tip' }, `${fmt(d.day)} · ${d.n.toLocaleString('es')} mensajes`)),
          ),
        ),
      ),
      h('div', { class: 'chart-x', 'aria-hidden': 'true' }, h('span', null, fmt(days[0]!.day)), h('span', null, fmt(days[Math.floor(days.length / 2)]!.day)), h('span', null, 'Hoy')),
    ),
  );
}

export async function overviewPage(): Promise<HTMLElement> {
  const data = await api<Overview>('/api/admin/overview');
  const s = data.stats;
  const stat = (label: string, value: number, iconName: IconName, href: string, hint?: string) =>
    h(
      'a',
      { class: 'card stat', href },
      h('div', { class: 'stat-top' }, h('span', null, label), icon(iconName, 18)),
      h('span', { class: 'stat-value' }, value.toLocaleString('es')),
      hint ? h('span', { class: 'stat-label' }, hint) : null,
    );

  const pending = data.checklist.filter((c) => !c.done);
  const doneCount = data.checklist.length - pending.length;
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
    pageHead('Inicio', 'Actividad del asistente y pasos pendientes para dejarlo listo.'),
    pending.length
      ? h(
          'div',
          { class: 'card', style: { marginBottom: '16px' } },
          cardHead('Configuración inicial', `${doneCount} de ${data.checklist.length} pasos completados`),
          h(
            'ul',
            { class: 'checklist' },
            ...data.checklist.map((c) =>
              c.done
                ? h('li', { class: 'is-done' }, h('div', null, h('span', { class: 'done' }, icon('circle-check', 18)), c.label))
                : h('li', null, h('a', { href: CHECK_LINKS[c.id] ?? '#' }, h('span', { class: 'todo' }, icon('circle-dashed', 18)), c.hint ? h('span', null, c.label, h('span', { class: 'muted small', style: { display: 'block' } }, c.hint)) : c.label, icon('chevron-right', 16))),
            ),
          ),
          h('div', { class: 'progress', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': String(data.checklist.length), 'aria-valuenow': String(doneCount) }, h('span', { style: { width: `${(doneCount / Math.max(1, data.checklist.length)) * 100}%` } })),
        )
      : null,
    h(
      'div',
      { class: 'grid grid-4' },
      stat('Conversaciones hoy', s.activeToday ?? 0, 'messages', '#/conversaciones', `${(s.messagesToday ?? 0).toLocaleString('es')} mensajes`),
      stat('Esperando a un asesor', s.waitingHuman ?? 0, 'user', '#/conversaciones?status=human', 'Bot en pausa'),
      stat('Clientes potenciales nuevos', s.newLeads ?? 0, 'user-star', '#/leads', 'Sin contactar'),
      stat('Productos en catálogo', s.products ?? 0, 'package', '#/catalogo', `${(s.conversations ?? 0).toLocaleString('es')} conversaciones en total`),
    ),
    h(
      'div',
      { class: 'grid grid-play', style: { marginTop: '16px' } },
      h('div', { class: 'card' }, cardHead('Mensajes recibidos', 'Últimos 14 días'), barChart(days)),
      h(
        'div',
        { class: 'grid' },
        h(
          'div',
          { class: 'card stack' },
          cardHead('WhatsApp', MODE_LABEL[wa.mode] ?? wa.mode, statusBadge(wa.state)),
          wa.account ? h('div', { class: 'row small' }, icon('brand-whatsapp', 16), wa.account) : null,
          wa.detail ? h('p', { class: 'small muted' }, wa.detail) : null,
          h('div', null, linkButton('Configurar canales', '#/canales', { icon: 'plug-connected', size: 'sm' })),
        ),
        h(
          'div',
          { class: 'card' },
          cardHead('Últimos 7 días'),
          h(
            'div',
            { class: 'stack small' },
            h('div', { class: 'row' }, icon('shield-check', 16), h('span', null, 'Mensajes filtrados por los guardarraíles'), h('span', { class: 'spacer' }), h('strong', null, String(s.guardrailHits7d ?? 0))),
            h('div', { class: 'row' }, icon('arrows-exchange', 16), h('span', null, 'Derivaciones a un asesor'), h('span', { class: 'spacer' }), h('strong', null, String(s.handoffs7d ?? 0))),
            h('div', { class: 'row' }, icon('sparkles', 16), h('span', null, 'Uso de IA (30 días)'), h('span', { class: 'spacer' }), h('strong', null, `${requests.toLocaleString('es')} solicitudes`)),
            h('div', { class: 'muted', style: { textAlign: 'right' } }, `${tokens.toLocaleString('es')} tokens`),
          ),
        ),
      ),
    ),
  );
}
