import { buildFormGrid } from '../forms.js';
import { add, api, clear, confirmDialog, copyButton, h, pageHead, statusBadge, toast, withBusy } from '../lib.js';
import { isAdmin, onLeave, onStream } from '../state.js';

type Obj = Record<string, unknown>;

interface ChannelStatus {
  whatsapp: { state: string; mode: string; detail?: string; qr?: string | null; account?: string | null };
  webhookUrl: string | null;
  verifyToken: string;
  publicUrl: string | null;
  widget: { enabled: boolean; publicKey: string };
}

const MODES = [
  { id: 'off', title: 'Desactivado', text: 'Solo chat web.' },
  { id: 'qr', title: 'Código QR', text: 'Vincula un WhatsApp escaneando un QR. Rápido para empezar; no es oficial y conviene para volumen bajo.' },
  { id: 'cloud', title: 'API oficial (Cloud API)', text: 'WhatsApp Business Platform de Meta. Estable, con botones y sin riesgo de bloqueo. El número queda solo para la API.' },
  { id: 'coexistence', title: 'Coexistencia oficial', text: 'API oficial y app WhatsApp Business en el mismo número: el equipo sigue respondiendo desde el celular y el bot se pausa cuando ellos escriben.' },
];

export async function channelsPage(): Promise<HTMLElement> {
  const res = await api<{ value: Obj; envManaged: string[] }>('/api/admin/settings/channels');
  const data = res.value as { whatsapp: Obj & { mode: string }; widget: Obj };
  let status = await api<ChannelStatus>('/api/admin/channels/status');
  const origin = location.origin;

  // ------------------------------------------------ Estado en vivo
  const statusBox = h('div', { class: 'stack' });
  const renderStatus = () => {
    clear(statusBox);
    const wa = status.whatsapp;
    add(statusBox, 
      h('div', { class: 'row' }, h('strong', null, 'Estado:'), statusBadge(wa.state), wa.account ? h('span', { class: 'muted' }, wa.account) : null),
      wa.detail ? h('p', { class: 'small' }, wa.detail) : null,
      wa.qr ? h('div', { class: 'qr-box' }, h('img', { src: wa.qr, alt: 'Código QR de WhatsApp' })) : null,
      wa.qr ? h('p', { class: 'muted small' }, 'En tu teléfono: WhatsApp → Configuración → Dispositivos vinculados → Vincular dispositivo.') : null,
    );
  };
  renderStatus();
  onLeave(
    onStream((event, payload) => {
      if (event !== 'channel') return;
      const p = payload as { status: ChannelStatus['whatsapp'] };
      status = { ...status, whatsapp: { ...status.whatsapp, ...p.status } };
      renderStatus();
    }),
  );

  // ------------------------------------------------ Selector de modo
  const modeBox = h('div', { class: 'choice-cards' });
  const cloudBox = h('div');
  const renderModes = () => {
    clear(modeBox);
    for (const m of MODES) {
      modeBox.appendChild(
        h(
          'button',
          {
            class: `choice ${data.whatsapp.mode === m.id ? 'selected' : ''}`,
            type: 'button',
            disabled: !isAdmin(),
            onclick: () => {
              data.whatsapp.mode = m.id;
              renderModes();
              renderCloud();
            },
          },
          h('strong', null, m.title),
          h('span', null, m.text),
        ),
      );
    }
  };

  const renderCloud = () => {
    clear(cloudBox);
    const mode = data.whatsapp.mode;
    if (mode === 'cloud' || mode === 'coexistence') {
      add(cloudBox, 
        h('h3', { style: { margin: '18px 0 6px' } }, 'Credenciales de Meta'),
        h(
          'ol',
          { class: 'small muted', style: { paddingLeft: '18px', margin: '0 0 12px' } },
          h('li', null, 'Crea una app tipo "Empresa" en developers.facebook.com y agrega el producto WhatsApp.'),
          mode === 'coexistence'
            ? h('li', null, 'Conecta tu número que ya usa la app WhatsApp Business mediante el registro integrado (Embedded Signup) de un proveedor o de tu app, eligiendo "Conectar app WhatsApp Business existente". Debes tener la app actualizada y el número activo.')
            : h('li', null, 'Agrega un número de teléfono que no esté en uso en la app de WhatsApp.'),
          h('li', null, 'Copia el Phone Number ID y genera un token permanente de usuario del sistema (con permisos whatsapp_business_messaging y whatsapp_business_management).'),
          h('li', null, 'En Configuración de la app → Básica copia el App Secret.'),
          h('li', null, mode === 'coexistence' ? 'En Webhooks pega la URL y el token de abajo y suscríbete a los campos "messages" y "smb_message_echoes".' : 'En Webhooks pega la URL y el token de abajo y suscríbete al campo "messages".'),
        ),
        buildFormGrid(data as unknown as Obj, [
          { type: 'text', key: 'whatsapp.cloud.phoneNumberId', label: 'Phone Number ID' },
          { type: 'text', key: 'whatsapp.cloud.businessAccountId', label: 'WhatsApp Business Account ID (opcional)' },
          { type: 'secret', key: 'whatsapp.cloud.accessToken', label: 'Access Token permanente', full: true },
          { type: 'secret', key: 'whatsapp.cloud.appSecret', label: 'App Secret', help: 'Necesario para verificar que los webhooks vienen de Meta.', full: true },
          { type: 'text', key: 'whatsapp.cloud.verifyToken', label: 'Token de verificación del webhook' },
          { type: 'text', key: 'whatsapp.cloud.graphVersion', label: 'Versión de la Graph API', placeholder: 'v23.0' },
          { type: 'toggle', key: 'whatsapp.interactive', label: 'Usar botones y listas interactivas' },
        ], res.envManaged),
        h(
          'div',
          { class: 'stack', style: { marginTop: '14px' } },
          h('div', { class: 'field-label' }, 'URL del webhook (Callback URL)'),
          status.webhookUrl
            ? h('div', { class: 'row' }, h('code', { class: 'code-box', style: { flex: '1' } }, status.webhookUrl), copyButton(() => status.webhookUrl ?? ''))
            : h('div', { class: 'alert alert-warning' }, `Define la variable PUBLIC_URL con la dirección pública https de tu servidor. Mientras tanto la ruta es ${origin}/webhook/whatsapp`),
        ),
      );
    }
    if (mode !== 'off') {
      add(cloudBox, 
        h('div', { style: { marginTop: '14px' } }, buildFormGrid(data as unknown as Obj, [{ type: 'toggle', key: 'whatsapp.pauseOnHumanReply', label: 'Pausar el bot cuando un humano responde desde el teléfono o la app', full: true }])),
      );
    }
  };
  renderModes();
  renderCloud();

  const save = h('button', { class: 'btn btn-primary', type: 'button', disabled: !isAdmin() }, 'Guardar y aplicar');
  save.addEventListener('click', () =>
    void withBusy(save, async () => {
      const updated = await api<{ value: Obj }>('/api/admin/settings/channels', { method: 'PUT', body: data });
      Object.assign(data, updated.value);
      renderCloud();
      toast('Canales actualizados');
      setTimeout(() => void api<ChannelStatus>('/api/admin/channels/status').then((s) => ((status = s), renderStatus())), 1500);
    }),
  );
  const restart = h('button', { class: 'btn', type: 'button', disabled: !isAdmin() }, 'Reiniciar conexión');
  restart.addEventListener('click', () => void withBusy(restart, async () => void (await api('/api/admin/channels/whatsapp/restart', { method: 'POST' }))));
  const logout = h('button', { class: 'btn btn-danger', type: 'button', disabled: !isAdmin() }, 'Desvincular número (QR)');
  logout.addEventListener('click', () =>
    void withBusy(logout, async () => {
      if (!(await confirmDialog('Se cerrará la sesión de WhatsApp vinculada y tendrás que escanear un nuevo QR.', 'Desvincular'))) return;
      await api('/api/admin/channels/whatsapp/logout', { method: 'POST' });
    }),
  );

  // ------------------------------------------------ Widget web
  const key = status.widget.publicKey;
  const base = status.publicUrl ?? origin;
  const scriptCode = `<script src="${base}/widget.js" data-key="${key}" async></script>`;
  const iframeCode = `<iframe src="${base}/chat?embed=1" style="width:100%;max-width:420px;height:620px;border:0;border-radius:16px" title="Chat"></iframe>`;
  const saveWidget = h('button', { class: 'btn btn-primary', type: 'button', disabled: !isAdmin() }, 'Guardar widget');
  saveWidget.addEventListener('click', () =>
    void withBusy(saveWidget, async () => {
      await api('/api/admin/settings/channels', { method: 'PUT', body: data });
      toast('Widget actualizado');
    }),
  );

  return h(
    'div',
    null,
    pageHead('Canales', 'Conecta WhatsApp y publica el chat en tu sitio web.'),
    h(
      'div',
      { class: 'card' },
      h('div', { class: 'card-head' }, h('div', null, h('h2', null, 'WhatsApp'), h('p', null, 'Elige cómo se conecta el número del negocio.'))),
      modeBox,
      cloudBox,
      h('div', { class: 'form-actions inline' }, data.whatsapp.mode === 'qr' ? logout : null, restart, save),
      h('div', { class: 'card', style: { background: 'var(--surface-2)', boxShadow: 'none' } }, statusBox),
    ),
    h(
      'div',
      { class: 'card' },
      h('div', { class: 'card-head' }, h('div', null, h('h2', null, 'Chat web (widget)'), h('p', null, 'Botón flotante de chat para cualquier sitio web, WordPress, Shopify, Wix, etc.'))),
      buildFormGrid(data as unknown as Obj, [
        { type: 'toggle', key: 'widget.enabled', label: 'Chat web activo' },
        { type: 'toggle', key: 'widget.openOnLoad', label: 'Abrir automáticamente al cargar la página' },
        { type: 'text', key: 'widget.title', label: 'Título' },
        { type: 'text', key: 'widget.subtitle', label: 'Subtítulo' },
        { type: 'color', key: 'widget.primaryColor', label: 'Color principal' },
        { type: 'select', key: 'widget.position', label: 'Posición', options: [{ value: 'right', label: 'Abajo a la derecha' }, { value: 'left', label: 'Abajo a la izquierda' }] },
        { type: 'text', key: 'widget.launcherLabel', label: 'Texto junto al botón' },
        { type: 'url', key: 'widget.avatarUrl', label: 'URL del avatar (opcional)' },
        { type: 'list', key: 'widget.allowedOrigins', label: 'Dominios autorizados', addLabel: 'Agregar dominio', help: 'Ej: mitienda.com. Si lo dejas vacío, cualquier sitio con la clave puede usar el chat.' },
      ]),
      h('div', { class: 'form-actions inline' }, saveWidget),
      h('h3', null, '1. Pegar en cualquier sitio web'),
      h('p', { class: 'muted small' }, 'Copia este código justo antes de </body>:'),
      h('div', { class: 'row', style: { alignItems: 'flex-start' } }, h('code', { class: 'code-box', style: { flex: '1' } }, scriptCode), copyButton(() => scriptCode)),
      h('h3', { style: { marginTop: '16px' } }, '2. WordPress'),
      h('p', { class: 'muted small' }, 'Instala el plugin incluido en la carpeta wordpress-plugin (súbelo como .zip en Plugins → Añadir nuevo) y en Ajustes → Chatbot IA pega:'),
      h('div', { class: 'grid grid-2' }, h('div', null, h('div', { class: 'field-label' }, 'URL del servidor'), h('div', { class: 'row' }, h('code', { class: 'code-box', style: { flex: '1' } }, base), copyButton(() => base))), h('div', null, h('div', { class: 'field-label' }, 'Clave pública'), h('div', { class: 'row' }, h('code', { class: 'code-box', style: { flex: '1' } }, key), copyButton(() => key)))),
      h('h3', { style: { marginTop: '16px' } }, '3. Página de chat o iframe'),
      h('p', { class: 'muted small' }, 'Enlace directo para compartir en redes, correos o un código QR:'),
      h('div', { class: 'row' }, h('a', { href: `${base}/chat`, target: '_blank', rel: 'noopener' }, `${base}/chat`), copyButton(() => `${base}/chat`)),
      h('p', { class: 'muted small', style: { marginTop: '8px' } }, 'O incrústalo dentro de una página:'),
      h('div', { class: 'row', style: { alignItems: 'flex-start' } }, h('code', { class: 'code-box', style: { flex: '1' } }, iframeCode), copyButton(() => iframeCode)),
    ),
  );
}
