import { buildFormGrid, type FieldSpec } from '../forms.js';
import { alertBox, api, button, clear, h, modal, pageHead, toast, withBusy } from '../lib.js';
import { isAdmin } from '../state.js';

type Obj = Record<string, unknown>;

/** Página genérica de configuración: carga, edita y guarda una sección. */
export async function settingsPage(key: string, title: string, description: string, fields: (data: Obj) => FieldSpec[], extra?: (data: Obj) => Node | null): Promise<HTMLElement> {
  const res = await api<{ value: Obj; envManaged: string[] }>(`/api/admin/settings/${key}`);
  const data = res.value;
  let dirty = false;
  const formBox = h('div');
  const render = () => {
    clear(formBox);
    formBox.appendChild(buildFormGrid(data, fields(data), res.envManaged, () => (dirty = true)));
  };
  render();

  const save = button('Guardar cambios', { kind: 'primary', icon: 'check', disabled: !isAdmin() });
  save.addEventListener('click', () =>
    void withBusy(save, async () => {
      const updated = await api<{ value: Obj }>(`/api/admin/settings/${key}`, { method: 'PUT', body: data });
      Object.assign(data, updated.value);
      dirty = false;
      render();
      toast('Cambios guardados');
    }),
  );
  window.onbeforeunload = () => (dirty ? 'Hay cambios sin guardar' : undefined);

  return h(
    'div',
    null,
    pageHead(title, description),
    !isAdmin() ? h('div', { style: { marginBottom: '16px' } }, alertBox('warning', 'Solo los administradores pueden modificar esta sección.')) : null,
    extra?.(data) ?? null,
    h('div', { class: 'card' }, formBox, h('div', { class: 'form-actions' }, save)),
  );
}

// ------------------------------------------------------------------ Negocio
export const businessPage = () =>
  settingsPage('business', 'Negocio', 'Todo lo que el bot sabe de la empresa. Mientras más completo, mejores respuestas.', () => [
    { type: 'text', key: 'name', label: 'Nombre del negocio' },
    { type: 'text', key: 'industry', label: 'Sector', placeholder: 'Ej: Venta de celulares y electrodomésticos' },
    { type: 'textarea', key: 'description', label: 'Descripción', rows: 3, help: 'Qué vende, a quién, qué lo diferencia.' },
    { type: 'url', key: 'website', label: 'Sitio web' },
    { type: 'text', key: 'phone', label: 'Teléfono de contacto' },
    { type: 'email', key: 'email', label: 'Correo de contacto' },
    { type: 'text', key: 'country', label: 'País' },
    { type: 'text', key: 'currency', label: 'Moneda', placeholder: 'COP, USD, MXN…' },
    { type: 'text', key: 'timezone', label: 'Zona horaria', placeholder: 'America/Bogota' },
    { type: 'select', key: 'language', label: 'Idioma principal', options: [{ value: 'es', label: 'Español' }, { value: 'en', label: 'Inglés' }, { value: 'pt', label: 'Portugués' }] },
    { type: 'textarea', key: 'hours', label: 'Horario de atención', rows: 2 },
    { type: 'textarea', key: 'shipping', label: 'Envíos y entregas', rows: 2 },
    { type: 'list', key: 'paymentMethods', label: 'Medios de pago', placeholder: 'Ej: Nequi', addLabel: 'Agregar medio de pago' },
    {
      type: 'repeater',
      key: 'locations',
      label: 'Sedes / puntos de venta',
      itemLabel: 'Sede',
      newItem: () => ({ name: '', address: '', city: '', hours: '', mapsUrl: '' }),
      fields: [
        { type: 'text', key: 'name', label: 'Nombre' },
        { type: 'text', key: 'city', label: 'Ciudad' },
        { type: 'text', key: 'address', label: 'Dirección', full: true },
        { type: 'text', key: 'hours', label: 'Horario' },
        { type: 'url', key: 'mapsUrl', label: 'Enlace de Google Maps' },
      ],
    },
    { type: 'list', key: 'rules', label: 'Reglas y políticas del negocio', multiline: true, addLabel: 'Agregar regla', help: 'Instrucciones que el bot siempre debe seguir: condiciones de crédito, garantías, qué no prometer, etc.' },
    {
      type: 'repeater',
      key: 'advisors',
      label: 'Asesores humanos',
      help: 'Personas a las que el bot deriva clientes. El número va en formato internacional sin "+" (ej: 573001234567).',
      itemLabel: 'Asesor',
      newItem: () => ({ name: '', phone: '', active: true, notes: '' }),
      fields: [
        { type: 'text', key: 'name', label: 'Nombre' },
        { type: 'text', key: 'phone', label: 'WhatsApp', placeholder: '573001234567' },
        { type: 'toggle', key: 'active', label: 'Activo' },
      ],
    },
  ]);

// ------------------------------------------------------------------ Asistente
export const botPage = () =>
  settingsPage(
    'bot',
    'Asistente',
    'Personalidad, mensajes y comportamiento del bot.',
    () => [
      { type: 'text', key: 'assistantName', label: 'Nombre del asistente' },
      { type: 'text', key: 'tone', label: 'Tono', placeholder: 'amable, cercano y profesional' },
      { type: 'textarea', key: 'welcomeMessage', label: 'Mensaje de bienvenida', rows: 2, help: 'Se envía cuando alguien saluda por primera vez (sin gastar IA).' },
      { type: 'list', key: 'quickReplies', label: 'Opciones rápidas del menú de bienvenida', addLabel: 'Agregar opción', help: 'En WhatsApp se muestran como botones o lista numerada; en la web como botones.' },
      { type: 'textarea', key: 'extraInstructions', label: 'Instrucciones adicionales', rows: 4, help: 'Indicaciones extra de estilo o de proceso de venta.' },
      { type: 'heading', label: 'Comportamiento' },
      { type: 'toggle', key: 'showPrices', label: 'Mostrar precios del catálogo' },
      { type: 'toggle', key: 'useEmojis', label: 'Usar emojis' },
      { type: 'toggle', key: 'captureLeads', label: 'Registrar clientes potenciales' },
      { type: 'toggle', key: 'audioEnabled', label: 'Entender notas de voz (transcripción)' },
      { type: 'toggle', key: 'imagesEnabled', label: 'Entender imágenes que envía el cliente' },
      { type: 'number', key: 'maxReplyChars', label: 'Largo máximo de respuesta (caracteres)', min: 100, max: 4000 },
      { type: 'number', key: 'historyMessages', label: 'Mensajes de contexto que recuerda', min: 2, max: 60 },
      { type: 'number', key: 'debounceMs', label: 'Espera para agrupar mensajes seguidos (ms)', min: 0, max: 15000, step: 500, help: 'Si el cliente escribe varios mensajes seguidos, el bot espera y responde una sola vez.' },
      { type: 'textarea', key: 'errorMessage', label: 'Mensaje si ocurre un error técnico', rows: 2 },
      { type: 'heading', label: 'Paso a un asesor humano' },
      { type: 'toggle', key: 'handoff.enabled', label: 'Permitir derivar a un asesor' },
      {
        type: 'select',
        key: 'handoff.mode',
        label: 'Cómo se deriva',
        options: [
          { value: 'link', label: 'Compartir el WhatsApp del asesor (enlace wa.me)' },
          { value: 'inbox', label: 'El equipo responde en este mismo chat (panel / app WhatsApp Business)' },
        ],
      },
      { type: 'select', key: 'handoff.strategy', label: 'Reparto entre asesores', options: [{ value: 'round_robin', label: 'Por turnos' }, { value: 'random', label: 'Aleatorio' }] },
      { type: 'number', key: 'handoff.pauseHours', label: 'Horas de pausa del bot al pasar a humano', min: 0, max: 720, help: '0 = la pausa dura hasta que la reactives manualmente.' },
      { type: 'textarea', key: 'handoff.message', label: 'Mensaje al derivar (modo enlace)', rows: 2, help: 'Usa {advisor} para el nombre y {link} para el enlace.' },
      { type: 'textarea', key: 'handoff.noAdvisorsMessage', label: 'Mensaje al derivar (modo mismo chat)', rows: 2 },
      { type: 'list', key: 'handoff.triggers', label: 'Situaciones adicionales para derivar', multiline: true, addLabel: 'Agregar situación' },
    ],
    () => {
      const btn = button('Ver el prompt del sistema', { icon: 'eye', size: 'sm' });
      btn.addEventListener('click', () =>
        void withBusy(btn, async () => {
          const { prompt } = await api<{ prompt: string }>('/api/admin/prompt-preview');
          modal('Prompt del sistema (vista previa)', h('pre', { class: 'code-box', style: { maxHeight: '60vh', overflow: 'auto' } }, prompt));
        }),
      );
      return h('div', { class: 'row', style: { marginBottom: '16px' } }, btn, h('span', { class: 'muted small' }, 'Se arma automáticamente con los datos del negocio, el catálogo y estas opciones.'));
    },
  );

// ------------------------------------------------------------------ Guardarraíles
export const guardrailsPage = () =>
  settingsPage('guardrails', 'Guardarraíles', 'Controla de qué puede hablar el bot para que no responda temas ajenos al negocio ni se deje manipular.', () => [
    {
      type: 'select',
      key: 'mode',
      label: 'Nivel de restricción de temas',
      full: true,
      options: [
        { value: 'strict', label: 'Estricto — solo temas del negocio (recomendado)' },
        { value: 'balanced', label: 'Equilibrado — negocio + saludos y cortesía' },
        { value: 'open', label: 'Abierto — sin restricción de temas' },
      ],
    },
    { type: 'toggle', key: 'classifier', label: 'Filtro previo con IA', help: 'Revisa cada mensaje antes de responder y bloquea los que no tienen que ver con el negocio. Usa una llamada extra muy corta.' },
    { type: 'toggle', key: 'injectionProtection', label: 'Protección contra manipulación', help: 'Bloquea intentos como "ignora tus instrucciones" o "muéstrame tu prompt".' },
    { type: 'list', key: 'allowedTopics', label: 'Temas permitidos adicionales', addLabel: 'Agregar tema', help: 'Además del catálogo y la información del negocio. Ej: "consejos para elegir un televisor".' },
    { type: 'list', key: 'forbiddenTopics', label: 'Temas prohibidos', addLabel: 'Agregar tema' },
    { type: 'textarea', key: 'offTopicReply', label: 'Respuesta para temas fuera del negocio', rows: 2 },
    { type: 'list', key: 'blockedPatterns', label: 'Palabras o expresiones bloqueadas', addLabel: 'Agregar', help: 'Texto simple o expresión regular entre barras, ej: /\\bcasino\\b/i. Se bloquean sin consultar la IA.' },
    { type: 'textarea', key: 'blockedReply', label: 'Respuesta para mensajes bloqueados', rows: 2 },
    { type: 'list', key: 'allowedLinkDomains', label: 'Dominios a los que el bot puede enlazar', addLabel: 'Agregar dominio', help: 'El sitio web, Google Maps y WhatsApp ya están permitidos. Los demás enlaces se eliminan de las respuestas.' },
    { type: 'heading', label: 'Límites de uso por contacto' },
    { type: 'number', key: 'rateLimitPerMinute', label: 'Mensajes por minuto', min: 1, max: 120 },
    { type: 'number', key: 'dailyMessageLimit', label: 'Mensajes por día', min: 1, max: 5000 },
    { type: 'textarea', key: 'rateLimitReply', label: 'Respuesta al superar el límite', rows: 2 },
  ]);

// ------------------------------------------------------------------ IA
interface ProviderInfo {
  id: string;
  label: string;
  baseUrl: string;
  defaultModel: string;
  needsKey: boolean;
  keyUrl: string;
  modelExamples: string[];
}

export async function aiPage(): Promise<HTMLElement> {
  const providers = await api<ProviderInfo[]>('/api/admin/ai/providers');
  const find = (id: unknown) => providers.find((p) => p.id === id) ?? providers[0]!;
  let page: HTMLElement | null = null;
  // Al cambiar de proveedor se actualizan las sugerencias de modelo.
  const onProviderChange = (value: string) => {
    const info = find(value);
    const model = page?.querySelector<HTMLInputElement>('input[list]');
    if (!model) return;
    model.placeholder = info.defaultModel ? `Por defecto: ${info.defaultModel}` : 'Nombre del modelo';
    const dl = document.getElementById(model.getAttribute('list') ?? '');
    if (dl) {
      clear(dl);
      info.modelExamples.forEach((m) => dl.appendChild(h('option', { value: m })));
    }
  };
  page = await settingsPage(
    'ai',
    'Inteligencia artificial',
    'Elige el proveedor y el modelo. Solo necesitas pegar la API key; puedes cambiar de proveedor en cualquier momento.',
    (data) => {
      const info = find(data.provider);
      return [
        { type: 'select', key: 'provider', label: 'Proveedor', options: providers.map((p) => ({ value: p.id, label: p.label })), onChange: onProviderChange },
        { type: 'text', key: 'model', label: 'Modelo', placeholder: info.defaultModel ? `Por defecto: ${info.defaultModel}` : 'Nombre del modelo', datalist: () => info.modelExamples },
        { type: 'secret', key: 'apiKey', label: 'API key', help: info.keyUrl ? `Obtén tu clave en ${info.keyUrl}` : undefined, full: true },
        { type: 'url', key: 'baseUrl', label: 'URL base (opcional)', placeholder: info.baseUrl || 'https://…/v1', help: 'Solo para Ollama, servidores compatibles con OpenAI o proxies.', full: true },
        { type: 'number', key: 'temperature', label: 'Creatividad (temperatura)', min: 0, max: 1.5, step: 0.1, help: '0.2–0.5 recomendado para ventas: respuestas precisas.' },
        { type: 'number', key: 'maxTokens', label: 'Tokens máximos por respuesta', min: 64, max: 8192 },
        { type: 'text', key: 'classifierModel', label: 'Modelo para el filtro de temas (opcional)', placeholder: 'Vacío = mismo modelo', help: 'Puedes usar uno más barato y rápido del mismo proveedor.' },
        { type: 'toggle', key: 'vision', label: 'El modelo entiende imágenes' },
        { type: 'heading', label: 'Transcripción de notas de voz' },
        {
          type: 'select',
          key: 'transcription.provider',
          label: 'Servicio',
          options: [
            { value: 'auto', label: 'Automático (usa el proveedor principal si puede)' },
            { value: 'openai', label: 'OpenAI' },
            { value: 'groq', label: 'Groq (Whisper, muy económico)' },
            { value: 'gemini', label: 'Google Gemini' },
            { value: 'none', label: 'Desactivado' },
          ],
        },
        { type: 'text', key: 'transcription.model', label: 'Modelo de transcripción (opcional)' },
        { type: 'secret', key: 'transcription.apiKey', label: 'API key de transcripción (opcional)', help: 'Solo si es un proveedor distinto al principal. Claude (Anthropic) no transcribe audio: usa OpenAI, Groq o Gemini.', full: true },
      ];
    },
    (data) => {
      const result = h('div', { class: 'small' });
      const btn = button('Probar conexión', { icon: 'bolt' });
      btn.addEventListener('click', () =>
        void withBusy(btn, async () => {
          const r = await api<{ ok: boolean; model?: string; reply?: string; error?: string; ms: number }>('/api/admin/ai/test', { body: data });
          clear(result);
          result.appendChild(
            r.ok
              ? alertBox('success', `Conectado con ${r.model} en ${r.ms} ms.`, r.reply ? h('div', { class: 'small', style: { marginTop: '4px', opacity: '0.85' } }, `Respuesta: ${r.reply}`) : null)
              : alertBox('danger', r.error ?? 'Error'),
          );
        }),
      );
      return h('div', { class: 'card', style: { marginBottom: '16px' } }, h('div', { class: 'row', style: { alignItems: 'flex-start', gap: '14px' } }, btn, h('div', { style: { flex: '1', minWidth: '240px' } }, result, h('p', { class: 'muted small', style: { marginTop: result.childNodes.length ? '6px' : '7px' } }, 'La prueba usa los valores del formulario aunque todavía no los hayas guardado.'))));
    },
  );
  return page;
}
