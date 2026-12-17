import { buildFormGrid } from '../forms.js';
import { add, alertBox, api, button, cardHead, clear, codeBlock, confirmDialog, copyButton, h, icon, pageHead, statusBadge, toast, withBusy, type IconName } from '../lib.js';
import { isAdmin, onLeave, onStream } from '../state.js';

type Obj = Record<string, unknown>;

interface ChannelStatus {
  whatsapp: { state: string; mode: string; detail?: string; qr?: string | null; account?: string | null; pairingCode?: string | null; pairingPhone?: string | null; pairingExpiresAt?: string | null };
  webhookUrl: string | null;
  verifyToken: string;
  publicUrl: string | null;
  widget: { enabled: boolean; publicKey: string };
}

const MODES: { id: string; title: string; text: string; icon: IconName }[] = [
  { id: 'off', title: 'Desactivado', text: 'Solo chat web.', icon: 'circle-x' },
  { id: 'qr', title: 'Dispositivo vinculado', text: 'Vincula un WhatsApp con un código QR o con un código de 8 caracteres. Rápido para empezar; no es oficial y conviene para volumen bajo.', icon: 'qrcode' },
  { id: 'cloud', title: 'API oficial (Cloud API)', text: 'WhatsApp Business Platform de Meta. Estable, con botones y sin riesgo de bloqueo. El número queda solo para la API.', icon: 'shield-check' },
  { id: 'coexistence', title: 'Coexistencia oficial', text: 'API oficial y app WhatsApp Business en el mismo número: el equipo sigue respondiendo desde el celular y el bot se pausa cuando ellos escriben.', icon: 'arrows-exchange' },
];

export async function channelsPage(): Promise<HTMLElement> {
  const res = await api<{ value: Obj; envManaged: string[] }>('/api/admin/settings/channels');
  const data = res.value as { whatsapp: Obj & { mode: string }; widget: Obj };
  let status = await api<ChannelStatus>('/api/admin/channels/status');
  // Cada botón guarda solo su parte: lo último guardado de la otra se envía tal cual.
  let savedWhatsapp = structuredClone(data.whatsapp);
  let savedWidget = structuredClone(data.widget);
  const origin = location.origin;

  // ------------------------------------------------ Estado en vivo
  const statusBox = h('div', { class: 'status-panel' });
  // Vincular con el número de teléfono (código de 8 caracteres) en vez de escanear el QR.
  const phoneInput = h('input', { type: 'tel', inputmode: 'tel', autocomplete: 'off', placeholder: 'Ej: 573001234567', 'aria-label': 'Número de WhatsApp con indicativo' });
  const codeBtn = button('Obtener código', { icon: 'key', disabled: !isAdmin() });
  codeBtn.addEventListener('click', () =>
    void withBusy(codeBtn, async () => {
      const phone = phoneInput.value.trim();
      if (!phone) {
        toast('Escribe el número con el indicativo del país.', 'error');
        return;
      }
      const res = await api<{ code: string; expiresAt: string }>('/api/admin/channels/whatsapp/pairing-code', { body: { phone } });
      status = { ...status, whatsapp: { ...status.whatsapp, state: 'pairing', qr: null, pairingCode: res.code, pairingPhone: phone.replace(/\D/g, ''), pairingExpiresAt: res.expiresAt } };
      renderStatus();
    }),
  );
  const linking = () => ['qr', 'pairing'].includes(status.whatsapp.state) || (status.whatsapp.state === 'disconnected' && !status.whatsapp.account);
  const timeOf = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' }) : '');

  const renderStatus = () => {
    clear(statusBox);
    const wa = status.whatsapp;
    const showLink = data.whatsapp.mode === 'qr' && wa.mode === 'qr' && linking();
    add(
      statusBox,
      h(
        'div',
        { class: 'stack', style: { flex: '1', minWidth: '220px' } },
        h('div', { class: 'row' }, h('strong', null, 'Estado de la conexión'), statusBadge(wa.state)),
        wa.account ? h('div', { class: 'row small' }, icon('brand-whatsapp', 16), wa.account) : null,
        wa.detail ? h('p', { class: 'small muted' }, wa.detail) : null,
        wa.pairingCode
          ? h(
              'ol',
              { class: 'steps' },
              h('li', null, 'Abre WhatsApp en el teléfono del negocio.'),
              h('li', null, 'Ve a Configuración y luego a Dispositivos vinculados.'),
              h('li', null, 'Toca Vincular dispositivo y luego «Vincular con el número de teléfono».'),
              h('li', null, `Escribe el código. Vence hacia las ${timeOf(wa.pairingExpiresAt)}; si vence, pide otro.`),
            )
          : wa.qr
            ? h(
                'ol',
                { class: 'steps' },
                h('li', null, 'Abre WhatsApp en el teléfono del negocio.'),
                h('li', null, 'Ve a Configuración y luego a Dispositivos vinculados.'),
                h('li', null, 'Toca Vincular dispositivo y escanea este código.'),
              )
            : null,
        showLink
          ? h(
              'div',
              { class: 'stack', style: { marginTop: '10px' } },
              h('div', { class: 'section-title', style: { margin: '0' } }, icon('device-mobile', 17), '¿El teléfono está en otro lugar?'),
              h('p', { class: 'small muted' }, 'Escribe el número de WhatsApp del negocio con el indicativo del país y pide un código de 8 caracteres para escribirlo en el teléfono.'),
              h('div', { class: 'row' }, phoneInput, codeBtn),
            )
          : null,
      ),
      wa.pairingCode
        ? h('div', { class: 'pairing-code', 'aria-label': 'Código de vinculación' }, wa.pairingCode)
        : wa.qr
          ? h('div', { class: 'qr-box' }, h('img', { src: wa.qr, alt: 'Código QR de WhatsApp' }))
          : null,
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
  const modeBox = h('div', { class: 'choice-cards', role: 'radiogroup', 'aria-label': 'Modo de conexión de WhatsApp' });
  const cloudBox = h('div');
  const renderModes = () => {
    clear(modeBox);
    for (const m of MODES) {
      const selected = data.whatsapp.mode === m.id;
      modeBox.appendChild(
        h(
          'button',
          {
            class: `choice ${selected ? 'selected' : ''}`,
            type: 'button',
            role: 'radio',
            'aria-checked': String(selected),
            disabled: !isAdmin(),
            onclick: () => {
              data.whatsapp.mode = m.id;
              renderModes();
              renderCloud();
              renderStatus();
            },
          },
          h('span', { class: 'choice-icon' }, icon(m.icon, 18)),
          selected ? h('span', { class: 'check' }, icon('circle-check', 18)) : null,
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
      add(
        cloudBox,
        h('div', { class: 'section-title' }, icon('key', 17), 'Credenciales de Meta'),
        h(
          'ol',
          { class: 'steps', style: { marginBottom: '18px' } },
          h('li', null, 'Crea una app tipo "Empresa" en developers.facebook.com y agrega el producto WhatsApp.'),
          mode === 'coexistence'
            ? h('li', null, 'Conecta el número que ya usa la app WhatsApp Business mediante el registro integrado (Embedded Signup), eligiendo "Conectar app WhatsApp Business existente". La app debe estar actualizada y el número activo.')
            : h('li', null, 'Agrega un número de teléfono que no esté en uso en la app de WhatsApp.'),
          h('li', null, 'Copia el Phone Number ID y genera un token permanente de usuario del sistema con los permisos whatsapp_business_messaging y whatsapp_business_management.'),
          h('li', null, 'En Configuración de la app, sección Básica, copia el App Secret.'),
          h('li', null, mode === 'coexistence' ? 'En Webhooks pega la URL y el token de abajo y suscríbete a los campos "messages" y "smb_message_echoes".' : 'En Webhooks pega la URL y el token de abajo y suscríbete al campo "messages".'),
        ),
        buildFormGrid(
          data as unknown as Obj,
          [
            { type: 'text', key: 'whatsapp.cloud.phoneNumberId', label: 'Phone Number ID' },
            { type: 'text', key: 'whatsapp.cloud.businessAccountId', label: 'WhatsApp Business Account ID (opcional)' },
            { type: 'secret', key: 'whatsapp.cloud.accessToken', label: 'Access Token permanente', full: true },
            { type: 'secret', key: 'whatsapp.cloud.appSecret', label: 'App Secret', help: 'Necesario para verificar que los webhooks vienen de Meta.', full: true },
            { type: 'text', key: 'whatsapp.cloud.verifyToken', label: 'Token de verificación del webhook' },
            { type: 'text', key: 'whatsapp.cloud.graphVersion', label: 'Versión de la Graph API', placeholder: 'v23.0' },
            { type: 'toggle', key: 'whatsapp.interactive', label: 'Usar botones y listas interactivas' },
          ],
          res.envManaged,
        ),
        h(
          'div',
          { class: 'field', style: { marginTop: '18px' } },
          h('div', { class: 'field-label' }, 'URL del webhook (Callback URL)'),
          status.webhookUrl ? codeBlock(status.webhookUrl) : alertBox('warning', `Define la variable PUBLIC_URL con la dirección pública https de tu servidor. Mientras tanto la ruta es ${origin}/webhook/whatsapp`),
        ),
      );
    }
    if (mode !== 'off') {
      add(cloudBox, h('div', { style: { marginTop: '18px' } }, buildFormGrid(data as unknown as Obj, [{ type: 'toggle', key: 'whatsapp.pauseOnHumanReply', label: 'Pausar el bot cuando un humano responde desde el teléfono o la app', full: true }])));
    }
  };
  renderModes();
  renderCloud();

  const save = button('Guardar y aplicar', { kind: 'primary', icon: 'check', disabled: !isAdmin() });
  save.addEventListener('click', () =>
    void withBusy(save, async () => {
      const updated = await api<{ value: typeof data }>('/api/admin/settings/channels', { method: 'PUT', body: { whatsapp: data.whatsapp, widget: savedWidget } });
      data.whatsapp = updated.value.whatsapp;
      savedWhatsapp = structuredClone(updated.value.whatsapp);
      renderCloud();
      toast('Canales actualizados');
      setTimeout(() => void api<ChannelStatus>('/api/admin/channels/status').then((s) => ((status = s), renderStatus())), 1500);
    }),
  );
  const restart = button('Reiniciar conexión', { icon: 'refresh', disabled: !isAdmin() });
  restart.addEventListener('click', () => void withBusy(restart, async () => void (await api('/api/admin/channels/whatsapp/restart', { method: 'POST' }))));
  const logout = button('Desvincular número', { icon: 'unlink', kind: 'danger', disabled: !isAdmin() });
  logout.addEventListener('click', () =>
    void withBusy(logout, async () => {
      if (!(await confirmDialog('Se cerrará la sesión de WhatsApp vinculada y tendrás que vincular el número otra vez (QR o código).', 'Desvincular'))) return;
      await api('/api/admin/channels/whatsapp/logout', { method: 'POST' });
    }),
  );

  // ------------------------------------------------ Widget web
  const key = status.widget.publicKey;
  const base = status.publicUrl ?? origin;
  const scriptCode = `<script src="${base}/widget.js" data-key="${key}" async></script>`;
  const iframeCode = `<iframe src="${base}/chat?embed=1" style="width:100%;max-width:420px;height:620px;border:0;border-radius:16px" title="Chat"></iframe>`;
  const saveWidget = button('Guardar widget', { kind: 'primary', icon: 'check', disabled: !isAdmin() });
  saveWidget.addEventListener('click', () =>
    void withBusy(saveWidget, async () => {
      await api('/api/admin/settings/channels', { method: 'PUT', body: { whatsapp: savedWhatsapp, widget: data.widget } });
      savedWidget = structuredClone(data.widget);
      toast('Widget actualizado');
    }),
  );

  const embedOption = (iconName: IconName, title: string, text: string, ...content: Node[]) =>
    h('div', { class: 'stack' }, h('div', { class: 'section-title', style: { margin: '0' } }, icon(iconName, 17), title), h('p', { class: 'muted small' }, text), ...content);

  return h(
    'div',
    null,
    pageHead('Canales', 'Conecta WhatsApp y publica el chat en tu sitio web.'),
    h(
      'div',
      { class: 'card' },
      cardHead('WhatsApp', 'Elige cómo se conecta el número del negocio.'),
      modeBox,
      cloudBox,
      statusBox,
      h('div', { class: 'form-actions inline' }, data.whatsapp.mode === 'qr' ? logout : null, restart, save),
    ),
    h(
      'div',
      { class: 'card' },
      cardHead('Chat web', 'Botón flotante de chat para cualquier sitio: WordPress, Shopify, Wix o una web propia.'),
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
      h('hr', { class: 'divider' }),
      h(
        'div',
        { class: 'grid', style: { gap: '22px' } },
        embedOption('code', 'Cualquier sitio web', 'Pega este código justo antes de </body>.', codeBlock(scriptCode)),
        embedOption(
          'brand-wordpress',
          'WordPress',
          'Sube el plugin de la carpeta wordpress-plugin como .zip en Plugins, Añadir nuevo. Luego, en Ajustes, Chatbot IA, pega estos dos datos:',
          h('div', { class: 'grid grid-2' }, h('div', { class: 'field' }, h('div', { class: 'field-label' }, 'URL del servidor'), codeBlock(base)), h('div', { class: 'field' }, h('div', { class: 'field-label' }, 'Clave pública'), codeBlock(key))),
        ),
        embedOption(
          'link',
          'Página de chat',
          'Enlace directo para redes sociales, correos o un código QR impreso.',
          h('div', { class: 'row' }, h('a', { class: 'row', href: `${base}/chat`, target: '_blank', rel: 'noopener', style: { display: 'inline-flex', gap: '6px' } }, `${base}/chat`, icon('external-link', 15)), copyButton(() => `${base}/chat`)),
        ),
        embedOption('device-desktop', 'Incrustado en una página (iframe)', 'Muestra el chat dentro del contenido en lugar de un botón flotante.', codeBlock(iframeCode)),
      ),
    ),
  );
}
