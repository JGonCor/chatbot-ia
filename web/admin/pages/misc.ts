import { buildFormGrid } from '../forms.js';
import { api, button, cardHead, clear, confirmDialog, emptyState, formatDate, h, icon, initials, linkButton, modal, pageHead, toast, withBusy, type IconName } from '../lib.js';
import { isAdmin, state } from '../state.js';

// ------------------------------------------------------------------ Clientes potenciales
interface Lead {
  id: number;
  conversation_id: number | null;
  name: string | null;
  phone: string | null;
  email: string | null;
  interest: string | null;
  notes: string | null;
  status: string;
  channel: string | null;
  updated_at: string;
}

const CHANNEL_LABEL: Record<string, string> = { whatsapp: 'WhatsApp', web: 'Chat web', test: 'Prueba' };

export async function leadsPage(): Promise<HTMLElement> {
  const box = h('div');
  let filter = '';
  const load = async () => {
    const rows = await api<Lead[]>(`/api/admin/leads${filter ? `?status=${filter}` : ''}`);
    clear(box);
    if (rows.length === 0) {
      box.appendChild(
        filter
          ? emptyState('search', 'Sin resultados', 'No hay clientes potenciales con este estado.')
          : emptyState('user-star', 'Aún no hay clientes potenciales', 'Cuando un cliente muestre interés y comparta sus datos, el bot lo registrará aquí.'),
      );
      return;
    }
    box.appendChild(
      h(
        'div',
        { class: 'table-wrap' },
        h(
          'table',
          null,
          h('thead', null, h('tr', null, ...['Cliente', 'Interés', 'Notas', 'Canal', 'Actualizado', 'Estado', ''].map((t) => h('th', null, t)))),
          h(
            'tbody',
            null,
            ...rows.map((l) => {
              const sel = h('select', { 'aria-label': 'Estado', style: { width: 'auto', height: '30px' } }, ...[['new', 'Nuevo'], ['contacted', 'Contactado'], ['won', 'Ganado'], ['lost', 'Perdido']].map(([v, t]) => h('option', { value: v, selected: v === l.status }, t)));
              sel.addEventListener('change', () => void api(`/api/admin/leads/${l.id}`, { method: 'PATCH', body: { status: sel.value } }).then(() => toast('Estado actualizado')));
              return h(
                'tr',
                null,
                h('td', null, h('div', { class: 'row', style: { flexWrap: 'nowrap' } }, h('span', { class: 'avatar' }, initials(l.name ?? '?')), h('div', null, h('div', { style: { fontWeight: '500' } }, l.name ?? 'Sin nombre'), h('div', { class: 'muted small' }, [l.phone, l.email].filter(Boolean).join(' · '))))),
                h('td', null, l.interest ?? ''),
                h('td', { class: 'small', style: { maxWidth: '280px', whiteSpace: 'pre-wrap' } }, l.notes ?? ''),
                h('td', { class: 'nowrap' }, l.channel ? (CHANNEL_LABEL[l.channel] ?? l.channel) : ''),
                h('td', { class: 'small nowrap' }, formatDate(l.updated_at)),
                h('td', null, sel),
                h(
                  'td',
                  { class: 'actions' },
                  l.conversation_id ? linkButton('Ver chat', `#/conversaciones?id=${l.conversation_id}`, { icon: 'messages', size: 'sm' }) : null,
                  button(null, {
                    icon: 'trash',
                    size: 'sm',
                    kind: 'danger',
                    title: 'Eliminar',
                    onClick: async () => {
                      if (!(await confirmDialog('Se eliminará este cliente potencial.', 'Eliminar'))) return;
                      await api(`/api/admin/leads/${l.id}`, { method: 'DELETE' });
                      await load();
                    },
                  }),
                ),
              );
            }),
          ),
        ),
      ),
    );
  };
  const sel = h('select', { 'aria-label': 'Filtrar por estado' }, ...[['', 'Todos los estados'], ['new', 'Nuevos'], ['contacted', 'Contactados'], ['won', 'Ganados'], ['lost', 'Perdidos']].map(([v, t]) => h('option', { value: v }, t)));
  sel.addEventListener('change', () => {
    filter = sel.value;
    void load();
  });
  await load();
  return h(
    'div',
    null,
    pageHead('Clientes potenciales', 'Personas interesadas que el bot identificó durante las conversaciones.', linkButton('Exportar CSV', '/api/admin/leads/export', { icon: 'download' })),
    h('div', { class: 'card flush' }, h('div', { class: 'toolbar' }, sel), box),
  );
}

// ------------------------------------------------------------------ Registro
interface EventRow {
  id: number;
  type: string;
  conversation_id: number | null;
  detail: string;
  created_at: string;
}

const EVENTS: Record<string, { label: string; icon: IconName; cls: string }> = {
  guardrail: { label: 'Filtro', icon: 'shield-check', cls: 'badge-primary' },
  handoff: { label: 'Derivación', icon: 'arrows-exchange', cls: 'badge-success' },
  error: { label: 'Error', icon: 'alert-circle', cls: 'badge-danger' },
  rate_limit: { label: 'Límite', icon: 'clock', cls: 'badge-warning' },
  channel: { label: 'Canal', icon: 'plug-connected', cls: '' },
  auth: { label: 'Acceso', icon: 'lock', cls: '' },
};

export async function logsPage(): Promise<HTMLElement> {
  const box = h('div');
  let type = '';
  const load = async () => {
    const rows = await api<EventRow[]>(`/api/admin/logs${type ? `?type=${type}` : ''}`);
    clear(box);
    if (rows.length === 0) {
      box.appendChild(emptyState('list-details', 'Sin eventos registrados', 'Aquí aparecen los mensajes bloqueados, derivaciones, errores e intentos de acceso.'));
      return;
    }
    box.appendChild(
      h(
        'div',
        { class: 'table-wrap' },
        h(
          'table',
          null,
          h('thead', null, h('tr', null, h('th', null, 'Fecha'), h('th', null, 'Tipo'), h('th', null, 'Detalle'), h('th', null, ''))),
          h(
            'tbody',
            null,
            ...rows.map((e) => {
              let detail = e.detail;
              try {
                const d = JSON.parse(e.detail) as Record<string, unknown>;
                detail = Object.entries(d)
                  .map(([k, v]) => `${k}: ${typeof v === 'string' ? v : JSON.stringify(v)}`)
                  .join(' · ');
              } catch {
                /* texto plano */
              }
              const ev = EVENTS[e.type];
              return h(
                'tr',
                null,
                h('td', { class: 'small nowrap muted' }, formatDate(e.created_at)),
                h('td', { class: 'nowrap' }, ev ? h('span', { class: `badge ${ev.cls}` }, icon(ev.icon, 13), ev.label) : h('span', { class: 'badge' }, e.type)),
                h('td', { class: 'small' }, detail),
                h('td', { class: 'actions' }, e.conversation_id ? linkButton('Ver chat', `#/conversaciones?id=${e.conversation_id}`, { icon: 'messages', size: 'sm' }) : null),
              );
            }),
          ),
        ),
      ),
    );
  };
  const sel = h('select', { 'aria-label': 'Tipo de evento' }, h('option', { value: '' }, 'Todos los tipos'), ...Object.entries(EVENTS).map(([v, t]) => h('option', { value: v }, t.label)));
  sel.addEventListener('change', () => {
    type = sel.value;
    void load();
  });
  await load();
  return h('div', null, pageHead('Registro', 'Mensajes bloqueados por los guardarraíles, derivaciones, errores e intentos de acceso.'), h('div', { class: 'card flush' }, h('div', { class: 'toolbar' }, sel), box));
}

// ------------------------------------------------------------------ Cuenta, usuarios y respaldo
interface UserRow {
  id: number;
  email: string;
  name: string;
  role: string;
  last_login_at: string | null;
}

export async function accountPage(): Promise<HTMLElement> {
  const pwd: Record<string, unknown> = { current: '', password: '' };
  const pwdBtn = button('Cambiar contraseña', { kind: 'primary', icon: 'lock' });
  pwdBtn.addEventListener('click', () =>
    void withBusy(pwdBtn, async () => {
      await api('/api/auth/password', { method: 'PUT', body: pwd });
      toast('Contraseña actualizada');
    }),
  );

  const usersBox = h('div');
  const loadUsers = async () => {
    if (!isAdmin()) return;
    const rows = await api<UserRow[]>('/api/admin/users');
    clear(usersBox);
    usersBox.appendChild(
      h(
        'div',
        { class: 'table-wrap bordered' },
        h(
          'table',
          null,
          h('thead', null, h('tr', null, h('th', null, 'Usuario'), h('th', null, 'Rol'), h('th', null, 'Último acceso'), h('th', null, ''))),
          h(
            'tbody',
            null,
            ...rows.map((u) =>
              h(
                'tr',
                null,
                h('td', null, h('div', { class: 'row', style: { flexWrap: 'nowrap' } }, h('span', { class: 'avatar' }, initials(u.name || u.email)), h('div', null, h('div', { style: { fontWeight: '500' } }, u.name), h('div', { class: 'muted small' }, u.email)))),
                h('td', null, h('span', { class: `badge ${u.role === 'admin' ? 'badge-primary' : ''}` }, u.role === 'admin' ? 'Administrador' : 'Asesor')),
                h('td', { class: 'small muted' }, formatDate(u.last_login_at) || 'Nunca'),
                h(
                  'td',
                  { class: 'actions' },
                  button('Contraseña', {
                    icon: 'key',
                    size: 'sm',
                    onClick: () => {
                      const d: Record<string, unknown> = { password: '' };
                      modal(`Nueva contraseña para ${u.name}`, buildFormGrid(d, [{ type: 'password', key: 'password', label: 'Contraseña (mínimo 8 caracteres)', full: true }]), [
                        { label: 'Guardar', kind: 'primary', onClick: async (close) => { await api(`/api/admin/users/${u.id}/password`, { method: 'PUT', body: d }); toast('Contraseña actualizada'); close(); } },
                      ]);
                    },
                  }),
                  u.id !== state.user?.id
                    ? button(null, {
                        icon: 'trash',
                        size: 'sm',
                        kind: 'danger',
                        title: 'Eliminar usuario',
                        onClick: async () => {
                          if (!(await confirmDialog(`Se eliminará el usuario ${u.email}.`, 'Eliminar'))) return;
                          await api(`/api/admin/users/${u.id}`, { method: 'DELETE' });
                          await loadUsers();
                        },
                      })
                    : null,
                ),
              ),
            ),
          ),
        ),
      ),
    );
  };
  await loadUsers();

  const addUser = () => {
    const d: Record<string, unknown> = { name: '', email: '', password: '', role: 'agent' };
    modal(
      'Nuevo usuario',
      buildFormGrid(d, [
        { type: 'text', key: 'name', label: 'Nombre' },
        { type: 'email', key: 'email', label: 'Correo' },
        { type: 'password', key: 'password', label: 'Contraseña (mínimo 8)' },
        { type: 'select', key: 'role', label: 'Rol', options: [{ value: 'agent', label: 'Asesor (atiende conversaciones)' }, { value: 'admin', label: 'Administrador (todo)' }] },
      ]),
      [{ label: 'Crear usuario', kind: 'primary', onClick: async (close) => { await api('/api/admin/users', { body: d }); toast('Usuario creado'); close(); await loadUsers(); } }],
    );
  };

  const backupFile = h('input', { type: 'file', accept: '.json' });
  const restoreBtn = button('Restaurar', { icon: 'restore' });
  restoreBtn.addEventListener('click', () =>
    void withBusy(restoreBtn, async () => {
      const f = backupFile.files?.[0];
      if (!f) throw new Error('Selecciona el archivo de respaldo');
      if (!(await confirmDialog('Se reemplazará la configuración, el catálogo y la base de conocimiento por los del respaldo. Las API keys actuales se conservan.', 'Restaurar'))) return;
      const form = new FormData();
      form.append('file', f);
      const r = await api<{ products: number; knowledge: number }>('/api/admin/backup', { form });
      toast(`Respaldo restaurado: ${r.products} productos, ${r.knowledge} entradas`);
    }),
  );

  return h(
    'div',
    null,
    pageHead('Cuenta y equipo', `Sesión iniciada como ${state.user?.email ?? ''}`),
    h(
      'div',
      { class: 'card' },
      cardHead('Mi contraseña'),
      buildFormGrid(pwd, [
        { type: 'password', key: 'current', label: 'Contraseña actual' },
        { type: 'password', key: 'password', label: 'Nueva contraseña (mínimo 8)' },
      ]),
      h('div', { class: 'form-actions inline' }, pwdBtn),
    ),
    isAdmin()
      ? h('div', { class: 'card' }, cardHead('Usuarios del panel', 'Los asesores atienden conversaciones; los administradores también configuran el bot.', button('Nuevo usuario', { icon: 'plus', kind: 'primary', size: 'sm', onClick: addUser })), usersBox)
      : null,
    isAdmin()
      ? h(
          'div',
          { class: 'card' },
          cardHead('Respaldo y plantillas', 'Descarga la configuración, el catálogo y la base de conocimiento en un archivo. Sirve como copia de seguridad o para clonar el bot para otro cliente (las API keys no se incluyen).'),
          h('div', { class: 'row', style: { gap: '12px' } }, linkButton('Descargar respaldo', '/api/admin/backup', { icon: 'download', kind: 'primary' }), h('span', { class: 'muted small' }, 'o restaura uno:'), backupFile, restoreBtn),
        )
      : null,
  );
}
