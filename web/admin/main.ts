import { alertBox, api, clear, errorMessage, h, icon, initials, setUnauthorizedHandler, withBusy, type IconName } from './lib.js';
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
  icon: IconName;
  group: string;
  render: (params: URLSearchParams) => Promise<HTMLElement>;
  adminOnly?: boolean;
}

const ROUTES: Route[] = [
  { path: 'inicio', label: 'Inicio', icon: 'layout-dashboard', group: 'Operación', render: overviewPage },
  { path: 'conversaciones', label: 'Conversaciones', icon: 'messages', group: 'Operación', render: inboxPage },
  { path: 'leads', label: 'Clientes potenciales', icon: 'user-star', group: 'Operación', render: leadsPage },
  { path: 'probar', label: 'Probar el bot', icon: 'flask', group: 'Operación', render: playgroundPage },
  { path: 'catalogo', label: 'Catálogo', icon: 'package', group: 'Contenido', render: catalogPage },
  { path: 'conocimiento', label: 'Base de conocimiento', icon: 'books', group: 'Contenido', render: knowledgePage },
  { path: 'negocio', label: 'Negocio', icon: 'building-store', group: 'Configuración', render: businessPage },
  { path: 'asistente', label: 'Asistente', icon: 'robot', group: 'Configuración', render: botPage },
  { path: 'guardarrailes', label: 'Guardarraíles', icon: 'shield-check', group: 'Configuración', render: guardrailsPage },
  { path: 'ia', label: 'Inteligencia artificial', icon: 'sparkles', group: 'Configuración', render: aiPage, adminOnly: true },
  { path: 'canales', label: 'Canales', icon: 'plug-connected', group: 'Configuración', render: channelsPage },
  { path: 'registro', label: 'Registro', icon: 'list-details', group: 'Sistema', render: logsPage },
  { path: 'cuenta', label: 'Cuenta y equipo', icon: 'users', group: 'Sistema', render: accountPage },
];

const app = document.getElementById('app')!;

function parseHash(): { path: string; params: URLSearchParams } {
  const raw = location.hash.replace(/^#\/?/, '');
  const [path, query] = raw.split('?');
  return { path: path || 'inicio', params: new URLSearchParams(query ?? '') };
}

const brand = (subtitle?: string) =>
  h('div', { class: 'brand' }, h('span', { class: 'brand-logo' }, icon('message-chatbot', 19)), h('div', null, 'Chatbot IA', subtitle ? h('small', null, subtitle) : null));

// ------------------------------------------------------------------ Tema claro / oscuro
const THEME_KEY = 'chatbot-admin-theme';
function currentTheme(): 'light' | 'dark' {
  const forced = document.documentElement.dataset.theme;
  if (forced === 'light' || forced === 'dark') return forced;
  return matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}
function applyStoredTheme(): void {
  try {
    const t = localStorage.getItem(THEME_KEY);
    if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t;
  } catch {
    /* almacenamiento bloqueado */
  }
}
function themeButton(): HTMLButtonElement {
  const btn = h('button', { class: 'btn-icon', type: 'button' });
  const paint = () => {
    const dark = currentTheme() === 'dark';
    btn.replaceChildren(icon(dark ? 'sun' : 'moon', 18));
    btn.title = dark ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro';
    btn.setAttribute('aria-label', btn.title);
  };
  btn.addEventListener('click', () => {
    const next = currentTheme() === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem(THEME_KEY, next);
    } catch {
      /* almacenamiento bloqueado */
    }
    paint();
  });
  paint();
  return btn;
}
applyStoredTheme();

function renderLogin(message?: string): void {
  disconnectStream();
  clear(app);
  document.title = 'Iniciar sesión · Chatbot IA';
  const email = h('input', { type: 'email', id: 'email', autocomplete: 'username', required: true, placeholder: 'nombre@empresa.com' });
  const password = h('input', { type: 'password', id: 'password', autocomplete: 'current-password', required: true });
  const error = h('div');
  const btn = h('button', { class: 'btn btn-primary', type: 'submit', style: { width: '100%', height: '38px' } }, 'Entrar');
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
        error.appendChild(alertBox('danger', errorMessage(err)));
      }
    });
  });
  app.appendChild(
    h(
      'div',
      { class: 'login' },
      h(
        'div',
        { class: 'login-box' },
        brand(),
        h(
          'div',
          { class: 'card' },
          h('h1', null, 'Iniciar sesión'),
          h('p', { class: 'muted', style: { marginBottom: '20px' } }, 'Accede al panel de administración del asistente.'),
          message ? h('div', { style: { marginBottom: '14px' } }, alertBox('warning', message)) : null,
          form,
        ),
        h('p', { class: 'foot' }, 'Si olvidaste tu contraseña, pide a un administrador que la restablezca.'),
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
    nav.appendChild(h('a', { class: 'nav-link', href: `#/${r.path}`, dataset: { path: r.path } }, icon(r.icon, 18), h('span', null, r.label)));
  }
  const logout = h('button', { class: 'btn-icon', type: 'button', title: 'Cerrar sesión', 'aria-label': 'Cerrar sesión' }, icon('logout', 18));
  logout.addEventListener('click', async () => {
    await api('/api/auth/logout', { method: 'POST' });
    state.user = null;
    renderLogin();
  });
  sidebar = h(
    'aside',
    { class: 'sidebar' },
    brand('Panel de administración'),
    nav,
    h(
      'div',
      { class: 'sidebar-footer' },
      h('div', { class: 'user-chip' }, h('span', { class: 'avatar' }, initials(state.user?.name ?? state.user?.email ?? '')), h('div', { class: 'who' }, h('strong', null, state.user?.name ?? ''), h('span', null, state.user?.role === 'admin' ? 'Administrador' : 'Asesor'))),
      themeButton(),
      logout,
    ),
  );
  main = h('div', { class: 'main-inner' });
  const topbar = h('div', { class: 'topbar' }, h('button', { class: 'btn-icon', type: 'button', 'aria-label': 'Menú', onclick: () => sidebar.classList.toggle('open') }, icon('menu-2', 20)), h('span', null, 'Chatbot IA'));
  sidebar.addEventListener('click', (e) => {
    if ((e.target as HTMLElement).closest('a')) sidebar.classList.remove('open');
  });
  app.appendChild(h('div', { class: 'layout' }, sidebar, h('div', null, topbar, h('main', { class: 'main', id: 'main' }, main))));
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
  main.appendChild(h('div', { class: 'muted row' }, icon('loader-2', 16), 'Cargando…'));
  try {
    const page = await route.render(params);
    if (token !== navToken) return;
    clear(main);
    main.appendChild(page);
    document.title = `${route.label} · Chatbot IA`;
  } catch (err) {
    if (token !== navToken) return;
    clear(main);
    main.appendChild(alertBox('danger', `No se pudo cargar la sección: ${errorMessage(err)}`));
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
