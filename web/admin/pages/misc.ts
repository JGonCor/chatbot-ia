import { buildFormGrid } from '../forms.js';
import { api, clear, confirmDialog, formatDate, h, modal, pageHead, toast, withBusy } from '../lib.js';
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

export async function leadsPage(): Promise<HTMLElement> {
  const box = h('div');
  let filter = '';
  const load = async () => {
    const rows = await api<Lead[]>(`/api/admin/leads${filter ? `?status=${filter}` : ''}`);
    clear(box);
    if (rows.length === 0) {
      box.appendChild(h('div', { class: 'empty' }, 'Cuando un cliente muestre interés y comparta sus datos, el bot lo registrará aquí.'));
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
              const sel = h('select', { 'aria-label': 'Estado' }, ...[['new', 'Nuevo'], ['contacted', 'Contactado'], ['won', 'Ganado'], ['lost', 'Perdido']].map(([v, t]) => h('option', { value: v, selected: v === l.status }, t)));
              sel.addEventListener('change', () => void api(`/api/admin/leads/${l.id}`, { method: 'PATCH', body: { status: sel.value } }).then(() => toast('Estado actualizado')));
              return h(
                'tr',
                null,
                h('td', null, h('strong', null, l.name ?? 'Sin nombre'), h('div', { class: 'muted small' }, [l.phone, l.email].filter(Boolean).join(' · '))),
                h('td', null, l.interest ?? ''),
                h('td', { class: 'small', style: { maxWidth: '280px', whiteSpace: 'pre-wrap' } }, l.notes ?? ''),
                h('td', null, l.channel ?? ''),
                h('td', { class: 'small' }, formatDate(l.updated_at)),
                h('td', null, sel),
                h(
                  'td',
                  { style: { whiteSpace: 'nowrap' } },
                  l.conversation_id ? h('a', { class: 'btn btn-sm', href: `#/conversaciones?id=${l.conversation_id}` }, 'Ver chat') : null,
                  h('button', {
                    class: 'btn btn-sm btn-danger',
                    type: 'button',
                    onclick: async () => {
                      if (!(await confirmDialog('Se eliminará este cliente potencial.', 'Eliminar'))) return;
                      await api(`/api/admin/leads/${l.id}`, { method: 'DELETE' });
                      await load();
                    },
                  }, '✕'),
                ),
              );
            }),
          ),
        ),
      ),
    );
  };
  const sel = h('select', { 'aria-label': 'Filtrar' }, ...[['', 'Todos'], ['new', 'Nuevos'], ['contacted', 'Contactados'], ['won', 'Ganados'], ['lost', 'Perdidos']].map(([v, t]) => h('option', { value: v }, t)));
  sel.addEventListener('change', () => {
    filter = sel.value;
    void load();
  });
  await load();
  return h('div', null, pageHead('Clientes potenciales', 'Personas interesadas que el bot identificó durante las conversaciones.', sel, h('a', { class: 'btn', href: '/api/admin/leads/export' }, 'Exportar CSV')), h('div', { class: 'card' }, box));
}

// ------------------------------------------------------------------ Registro
interface EventRow {
  id: number;
  type: string;
  conversation_id: number | null;
  detail: string;
  created_at: string;
}

const EVENT_LABEL: Record<string, string> = { guardrail: '🛡️ Filtro', handoff: '🧑‍💼 Derivación', error: '⚠️ Error', rate_limit: '⏱️ Límite', channel: '📡 Canal', auth: '🔐 Acceso' };

export async function logsPage(): Promise<HTMLElement> {
  const box = h('div');
  let type = '';
  const load = async () => {
    const rows = await api<EventRow[]>(`/api/admin/logs${type ? `?type=${type}` : ''}`);
    clear(box);
    if (rows.length === 0) {
      box.appendChild(h('div', { class: 'empty' }, 'Sin eventos registrados.'));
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
              return h(
                'tr',
                null,
                h('td', { class: 'small', style: { whiteSpace: 'nowrap' } }, formatDate(e.created_at)),
                h('td', { style: { whiteSpace: 'nowrap' } }, EVENT_LABEL[e.type] ?? e.type),
                h('td', { class: 'small' }, detail),
                h('td', null, e.conversation_id ? h('a', { class: 'btn btn-sm', href: `#/conversaciones?id=${e.conversation_id}` }, 'Chat') : null),
              );
            }),
          ),
        ),
      ),
    );
  };
  const sel = h('select', { 'aria-label': 'Tipo' }, h('option', { value: '' }, 'Todos'), ...Object.entries(EVENT_LABEL).map(([v, t]) => h('option', { value: v }, t)));
  sel.addEventListener('change', () => {
    type = sel.value;
    void load();
  });
  await load();
  return h('div', null, pageHead('Registro', 'Mensajes bloqueados por los guardarraíles, derivaciones, errores e intentos de acceso.', sel), h('div', { class: 'card' }, box));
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
  const pwdBtn = h('button', { class: 'btn btn-primary', type: 'button' }, 'Cambiar contraseña');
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
        { class: 'table-wrap' },
        h(
          'table',
          null,
          h('thead', null, h('tr', null, h('th', null, 'Nombre'), h('th', null, 'Correo'), h('th', null, 'Rol'), h('th', null, 'Último acceso'), h('th', null, ''))),
          h(
            'tbody',
            null,
            ...rows.map((u) =>
              h(
                'tr',
                null,
                h('td', null, u.name),
                h('td', null, u.email),
                h('td', null, u.role === 'admin' ? 'Administrador' : 'Asesor'),
                h('td', { class: 'small' }, formatDate(u.last_login_at) || '—'),
                h(
                  'td',
                  { style: { whiteSpace: 'nowrap' } },
                  h('button', {
                    class: 'btn btn-sm',
                    type: 'button',
                    onclick: () => {
                      const d: Record<string, unknown> = { password: '' };
                      modal(`Nueva contraseña para ${u.name}`, buildFormGrid(d, [{ type: 'password', key: 'password', label: 'Contraseña (mín. 8 caracteres)', full: true }]), [
                        { label: 'Guardar', kind: 'primary', onClick: async (close) => { await api(`/api/admin/users/${u.id}/password`, { method: 'PUT', body: d }); toast('Contraseña actualizada'); close(); } },
                      ]);
                    },
                  }, 'Contraseña'),
                  u.id !== state.user?.id
                    ? h('button', {
                        class: 'btn btn-sm btn-danger',
                        type: 'button',
                        onclick: async () => {
                          if (!(await confirmDialog(`Se eliminará el usuario ${u.email}.`, 'Eliminar'))) return;
                          await api(`/api/admin/users/${u.id}`, { method: 'DELETE' });
                          await loadUsers();
                        },
                      }, '✕')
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
        { type: 'password', key: 'password', label: 'Contraseña (mín. 8)' },
        { type: 'select', key: 'role', label: 'Rol', options: [{ value: 'agent', label: 'Asesor (atiende conversaciones)' }, { value: 'admin', label: 'Administrador (todo)' }] },
      ]),
      [{ label: 'Crear', kind: 'primary', onClick: async (close) => { await api('/api/admin/users', { body: d }); toast('Usuario creado'); close(); await loadUsers(); } }],
    );
  };

  const backupFile = h('input', { type: 'file', accept: '.json' });
  const restoreBtn = h('button', { class: 'btn', type: 'button' }, 'Restaurar respaldo');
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
    h('div', { class: 'card' }, h('h2', { style: { marginBottom: '12px' } }, 'Mi contraseña'), buildFormGrid(pwd, [{ type: 'password', key: 'current', label: 'Contraseña actual' }, { type: 'password', key: 'password', label: 'Nueva contraseña (mín. 8)' }]), h('div', { class: 'form-actions' }, pwdBtn)),
    isAdmin()
      ? h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('div', null, h('h2', null, 'Usuarios del panel'), h('p', null, 'Los asesores pueden atender conversaciones; los administradores también configuran el bot.')), h('button', { class: 'btn btn-primary', type: 'button', onclick: addUser }, '+ Nuevo usuario')), usersBox)
      : null,
    isAdmin()
      ? h(
          'div',
          { class: 'card stack' },
          h('h2', null, 'Respaldo y plantillas'),
          h('p', { class: 'muted' }, 'Descarga toda la configuración, el catálogo y la base de conocimiento en un archivo. Sirve como copia de seguridad o para clonar el bot para otro cliente (las API keys no se incluyen).'),
          h('div', { class: 'row' }, h('a', { class: 'btn btn-primary', href: '/api/admin/backup' }, 'Descargar respaldo'), backupFile, restoreBtn),
        )
      : null,
  );
}

