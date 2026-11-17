import { api, clear, errorMessage, h, setUnauthorizedHandler, withBusy } from './lib.js';
import { accountPage, leadsPage, logsPage } from './pages/misc.js';
import { catalogPage } from './pages/catalog.js';
import { channelsPage } from './pages/channels.js';
import { inboxPage } from './pages/inbox.js';
import { knowledgePage } from './pages/knowledge.js';
import { overviewPage } from './pages/overview.js';
import { playgroundPage } from './pages/playground.js';
import { aiPage, botPage, businessPage, guardrailsPage } from './pages/settings.js';
import { connectStream, disconnectStream, runLeave, state, type User } from './state.js';

interface Route {
  path: string;
  label: string;
  icon: string;
  group: string;
  render: (params: URLSearchParams) => Promise<HTMLElement>;
  adminOnly?: boolean;
}

const ROUTES: Route[] = [
  { path: 'inicio', label: 'Inicio', icon: '🏠', group: 'Operación', render: overviewPage },
  { path: 'conversaciones', label: 'Conversaciones', icon: '💬', group: 'Operación', render: inboxPage },
  { path: 'leads', label: 'Clientes potenciales', icon: '⭐', group: 'Operación', render: leadsPage },
  { path: 'probar', label: 'Probar el bot', icon: '🧪', group: 'Operación', render: playgroundPage },
  { path: 'catalogo', label: 'Catálogo', icon: '🛍️', group: 'Contenido', render: catalogPage },
  { path: 'conocimiento', label: 'Base de conocimiento', icon: '📚', group: 'Contenido', render: knowledgePage },
  { path: 'negocio', label: 'Negocio', icon: '🏢', group: 'Configuración', render: businessPage },
  { path: 'asistente', label: 'Asistente', icon: '🤖', group: 'Configuración', render: botPage },
  { path: 'guardarrailes', label: 'Guardarraíles', icon: '🛡️', group: 'Configuración', render: guardrailsPage },
  { path: 'ia', label: 'Inteligencia artificial', icon: '🧠', group: 'Configuración', render: aiPage, adminOnly: true },
  { path: 'canales', label: 'Canales', icon: '📡', group: 'Configuración', render: channelsPage },
  { path: 'registro', label: 'Registro', icon: '📋', group: 'Sistema', render: logsPage },
  { path: 'cuenta', label: 'Cuenta y equipo', icon: '👤', group: 'Sistema', render: accountPage },
];

const app = document.getElementById('app')!;

function parseHash(): { path: string; params: URLSearchParams } {
  const raw = location.hash.replace(/^#\/?/, '');
  const [path, query] = raw.split('?');
  return { path: path || 'inicio', params: new URLSearchParams(query ?? '') };
}

function renderLogin(message?: string): void {
  disconnectStream();
  clear(app);
  const email = h('input', { type: 'email', id: 'email', autocomplete: 'username', required: true });
  const password = h('input', { type: 'password', id: 'password', autocomplete: 'current-password', required: true });
  const error = h('div');
  const btn = h('button', { class: 'btn btn-primary', type: 'submit', style: { width: '100%' } }, 'Entrar');
  const form = h(
    'form',
    { class: 'stack' },
    h('div', { class: 'field' }, h('label', { for: 'email' }, 'Correo'), email),
    h('div', { class: 'field' }, h('label', { for: 'password' }, 'Contraseña'), password),
    error,
    btn,
  );
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    void withBusy(btn, async () => {
      clear(error);
      try {
        const { user } = await api<{ user: User }>('/api/auth/login', { body: { email: email.value, password: password.value } });
        state.user = user;
        renderShell();
      } catch (err) {
        error.appendChild(h('div', { class: 'alert alert-danger' }, errorMessage(err)));
      }
    });
  });
  app.appendChild(
    h(
      'div',
      { class: 'login' },
      h(
        'div',
        { class: 'card' },
        h('div', { class: 'brand', style: { color: 'inherit', padding: '0 0 12px' } }, h('span', { class: 'brand-logo' }, '💬'), 'Chatbot IA'),
        h('h1', null, 'Iniciar sesión'),
        h('p', { class: 'muted', style: { marginBottom: '18px' } }, 'Panel de administración del asistente.'),
        message ? h('div', { class: 'alert alert-warning', style: { marginBottom: '12px' } }, message) : null,
        form,
      ),
    ),
  );
  email.focus();
}

let main: HTMLElement;
let sidebar: HTMLElement;

function renderShell(): void {
  clear(app);
  connectStream();
  const nav = h('nav', { 'aria-label': 'Secciones' });
  let group = '';
  for (const r of ROUTES) {
    if (r.adminOnly && state.user?.role !== 'admin') continue;
    if (r.group !== group) {
      group = r.group;
      nav.appendChild(h('div', { class: 'nav-group' }, group));
    }
    nav.appendChild(h('a', { class: 'nav-link', href: `#/${r.path}`, dataset: { path: r.path } }, h('span', { 'aria-hidden': 'true' }, r.icon), r.label));
  }
  sidebar = h(
    'aside',
    { class: 'sidebar' },
    h('div', { class: 'brand' }, h('span', { class: 'brand-logo' }, '💬'), 'Chatbot IA'),
    nav,
    h(
      'div',
      { class: 'sidebar-footer' },
      h('div', { style: { color: '#fff' } }, state.user?.name ?? ''),
      h('div', { class: 'muted small' }, state.user?.role === 'admin' ? 'Administrador' : 'Asesor'),
      h('button', {
        class: 'nav-link',
        type: 'button',
        style: { marginTop: '8px', paddingLeft: '0' },
        onclick: async () => {
          await api('/api/auth/logout', { method: 'POST' });
          state.user = null;
          renderLogin();
        },
      }, '↩ Cerrar sesión'),
    ),
  );
  main = h('main', { class: 'main', id: 'main' });
  const topbar = h('div', { class: 'topbar' }, h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Menú', onclick: () => sidebar.classList.toggle('open') }, '☰'), h('strong', null, 'Chatbot IA'));
  sidebar.addEventListener('click', (e) => {
    if ((e.target as HTMLElement).closest('a')) sidebar.classList.remove('open');
  });
  app.appendChild(h('div', { class: 'layout' }, sidebar, h('div', null, topbar, main)));
  void navigate();
}

let navToken = 0;
async function navigate(): Promise<void> {
  if (!state.user || !main) return;
  runLeave();
  window.onbeforeunload = null;
  const { path, params } = parseHash();
  const route = ROUTES.find((r) => r.path === path) ?? ROUTES[0]!;
  sidebar.querySelectorAll<HTMLElement>('.nav-link[data-path]').forEach((a) => a.classList.toggle('active', a.dataset.path === route.path));
  const token = ++navToken;
  clear(main);
  main.appendChild(h('div', { class: 'muted' }, 'Cargando…'));
  try {
    const page = await route.render(params);
    if (token !== navToken) return;
    clear(main);
    main.appendChild(page);
    document.title = `${route.label} · Chatbot IA`;
  } catch (err) {
    if (token !== navToken) return;
    clear(main);
    main.appendChild(h('div', { class: 'alert alert-danger' }, `No se pudo cargar la sección: ${errorMessage(err)}`));
  }
}

window.addEventListener('hashchange', () => void navigate());

setUnauthorizedHandler(() => {
  if (state.user) {
    state.user = null;
    renderLogin('Tu sesión expiró. Vuelve a iniciar sesión.');
  }
});

async function boot(): Promise<void> {
  try {
    const { user } = await api<{ user: User }>('/api/auth/me');
    state.user = user;
    renderShell();
  } catch {
    renderLogin();
  }
}

void boot();
