import { buildFormGrid, getPath, setPath, type FieldSpec } from '../forms.js';
import { modelPicker } from '../model-picker.js';
import { alertBox, api, button, clear, h, modal, pageHead, toast, withBusy } from '../lib.js';
import { isAdmin } from '../state.js';

type Obj = Record<string, unknown>;

export interface FormCtx {
  /** Vuelve a dibujar el formulario (p. ej. cuando una opción cambia los campos que dependen de ella). */
  rerender: () => void;
  /** Marca el formulario con cambios sin guardar. */
  markDirty: () => void;
  isAdmin: boolean;
}

/** Página genérica de configuración: carga, edita y guarda una sección. */
export async function settingsPage(key: string, title: string, description: string, fields: (data: Obj, ctx: FormCtx) => FieldSpec[], extra?: (data: Obj) => Node | null): Promise<HTMLElement> {
  const res = await api<{ value: Obj; envManaged: string[] }>(`/api/admin/settings/${key}`);
  const data = res.value;
  let dirty = false;
  const formBox = h('div');
  const ctx: FormCtx = { rerender: () => render(), markDirty: () => (dirty = true), isAdmin: isAdmin() };
  const render = () => {
    clear(formBox);
    formBox.appendChild(buildFormGrid(data, fields(data, ctx), res.envManaged, () => (dirty = true)));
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
/** País → moneda y zona horaria habituales (se proponen al cambiar el país). */
const COUNTRIES: { name: string; currency: string; timezone: string }[] = [
  { name: 'Argentina', currency: 'ARS', timezone: 'America/Argentina/Buenos_Aires' },
  { name: 'Bolivia', currency: 'BOB', timezone: 'America/La_Paz' },
  { name: 'Brasil', currency: 'BRL', timezone: 'America/Sao_Paulo' },
  { name: 'Canadá', currency: 'CAD', timezone: 'America/Toronto' },
  { name: 'Chile', currency: 'CLP', timezone: 'America/Santiago' },
  { name: 'Colombia', currency: 'COP', timezone: 'America/Bogota' },
  { name: 'Costa Rica', currency: 'CRC', timezone: 'America/Costa_Rica' },
  { name: 'Cuba', currency: 'CUP', timezone: 'America/Havana' },
  { name: 'Ecuador', currency: 'USD', timezone: 'America/Guayaquil' },
  { name: 'El Salvador', currency: 'USD', timezone: 'America/El_Salvador' },
  { name: 'España', currency: 'EUR', timezone: 'Europe/Madrid' },
  { name: 'Estados Unidos', currency: 'USD', timezone: 'America/New_York' },
  { name: 'Guatemala', currency: 'GTQ', timezone: 'America/Guatemala' },
  { name: 'Honduras', currency: 'HNL', timezone: 'America/Tegucigalpa' },
  { name: 'México', currency: 'MXN', timezone: 'America/Mexico_City' },
  { name: 'Nicaragua', currency: 'NIO', timezone: 'America/Managua' },
  { name: 'Panamá', currency: 'USD', timezone: 'America/Panama' },
  { name: 'Paraguay', currency: 'PYG', timezone: 'America/Asuncion' },
  { name: 'Perú', currency: 'PEN', timezone: 'America/Lima' },
  { name: 'Portugal', currency: 'EUR', timezone: 'Europe/Lisbon' },
  { name: 'Puerto Rico', currency: 'USD', timezone: 'America/Puerto_Rico' },
  { name: 'República Dominicana', currency: 'DOP', timezone: 'America/Santo_Domingo' },
  { name: 'Uruguay', currency: 'UYU', timezone: 'America/Montevideo' },
  { name: 'Venezuela', currency: 'VES', timezone: 'America/Caracas' },
];

const supported = (kind: 'currency' | 'timeZone', fallback: string[]): string[] => {
  try {
    return (Intl as unknown as { supportedValuesOf: (k: string) => string[] }).supportedValuesOf(kind);
  } catch {
    return fallback;
  }
};

function currencyOptions(): { value: string; label: string }[] {
  const names = new Intl.DisplayNames(['es'], { type: 'currency' });
  return supported('currency', COUNTRIES.map((c) => c.currency)).map((c) => ({ value: c, label: `${c} · ${names.of(c) ?? c}` }));
}

function timezoneOptions(): { value: string; label: string }[] {
  return supported('timeZone', COUNTRIES.map((c) => c.timezone)).map((z) => ({ value: z, label: z.replace(/_/g, ' ') }));
}

export async function businessPage(): Promise<HTMLElement> {
  // Usuarios del panel para ligarlos a los asesores (solo los administradores pueden listarlos).
  const panelUsers = isAdmin() ? await api<{ email: string; name: string }[]>('/api/admin/users').catch(() => []) : [];
  const currencies = currencyOptions();
  const timezones = timezoneOptions();
  return settingsPage('business', 'Negocio', 'Todo lo que el bot sabe de la empresa. Mientras más completo, mejores respuestas.', (data, ctx) => [
    { type: 'text', key: 'name', label: 'Nombre del negocio' },
    { type: 'text', key: 'industry', label: 'Sector', placeholder: 'Ej: Venta de celulares y electrodomésticos' },
    { type: 'textarea', key: 'description', label: 'Descripción', rows: 3, help: 'Qué vende, a quién, qué lo diferencia.' },
    { type: 'url', key: 'website', label: 'Sitio web' },
    { type: 'text', key: 'phone', label: 'Teléfono de contacto' },
    { type: 'email', key: 'email', label: 'Correo de contacto' },
    {
      type: 'select',
      key: 'country',
      label: 'País',
      help: 'Al cambiarlo se proponen su moneda y zona horaria.',
      options: COUNTRIES.map((c) => ({ value: c.name, label: c.name })),
      onChange: (value) => {
        const c = COUNTRIES.find((x) => x.name === value);
        if (c) {
          data.currency = c.currency;
          data.timezone = c.timezone;
          ctx.rerender();
        }
      },
    },
    { type: 'select', key: 'currency', label: 'Moneda', options: currencies },
    { type: 'select', key: 'timezone', label: 'Zona horaria', options: timezones },
    {
      type: 'select',
      key: 'language',
      label: 'Idioma principal',
      options: [
        { value: 'es', label: 'Español' },
        { value: 'en', label: 'Inglés' },
        { value: 'pt', label: 'Portugués' },
        { value: 'fr', label: 'Francés' },
        { value: 'it', label: 'Italiano' },
        { value: 'de', label: 'Alemán' },
      ],
    },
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
      help: 'Personas a las que el bot deriva clientes (el modo se elige en Asistente). El WhatsApp es obligatorio para compartir el enlace del asesor; va en formato internacional sin "+" (ej: 573001234567).',
      itemLabel: 'Asesor',
      newItem: () => ({ name: '', phone: '', active: true, userEmail: '', notes: '' }),
      fields: [
        { type: 'text', key: 'name', label: 'Nombre' },
        { type: 'text', key: 'phone', label: 'WhatsApp', placeholder: '573001234567' },
        panelUsers.length
          ? {
              type: 'select',
              key: 'userEmail',
              label: 'Usuario del panel',
              help: 'Para que vea sus conversaciones en "Asignadas a mí".',
              options: [{ value: '', label: 'Ninguno' }, ...panelUsers.map((u) => ({ value: u.email.toLowerCase(), label: `${u.name} (${u.email})` }))],
            }
          : { type: 'email', key: 'userEmail', label: 'Correo del usuario del panel (opcional)', help: 'Para que vea sus conversaciones en "Asignadas a mí".' },
        { type: 'toggle', key: 'active', label: 'Activo' },
      ],
    },
  ]);
}

// ------------------------------------------------------------------ Asistente
export async function botPage(): Promise<HTMLElement> {
  const business = await api<{ value: { advisors?: { name: string; phone: string; active: boolean }[] } }>('/api/admin/settings/business');
  const active = (business.value.advisors ?? []).filter((a) => a.active);
  const withPhone = active.filter((a) => a.phone);
  const advisorsNote = (data: Obj): Node => {
    const mode = getPath(data, 'handoff.mode');
    const link = h('a', { href: '#/negocio' }, 'Negocio → Asesores humanos');
    if (active.length === 0) return alertBox('warning', 'No hay asesores activos. El equipo responderá desde el panel. Agrégalos en ', link, '.');
    if (mode === 'link' && withPhone.length === 0)
      return alertBox('warning', 'Ningún asesor activo tiene WhatsApp, así que no hay enlace que compartir: el bot pasará la conversación al panel (modo mismo chat). Agrega los números en ', link, '.');
    const names = (mode === 'link' ? withPhone : active).map((a) => a.name).join(', ');
    return alertBox('info', `Asesores que reciben clientes: ${names}. Se editan en `, link, '.');
  };
  return settingsPage(
    'bot',
    'Asistente',
    'Personalidad, mensajes y comportamiento del bot.',
    (data, ctx) => [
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
      { type: 'toggle', key: 'documentsEnabled', label: 'Leer archivos que envía el cliente (PDF, Word, Excel y texto)' },
      { type: 'toggle', key: 'voiceReplies', label: 'Responder con nota de voz cuando el cliente envía una nota de voz', help: 'Necesita un servicio de voz en Inteligencia artificial. Si no hay, responde en texto.' },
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
        onChange: () => ctx.rerender(),
      },
      { type: 'custom', full: true, render: () => advisorsNote(data) },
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
}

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
  transcribes: boolean;
  transcriptionModel: string | null;
}

const TRANSCRIPTION_SERVICES = ['openai', 'groq', 'gemini'] as const;

export async function aiPage(): Promise<HTMLElement> {
  const providers = await api<ProviderInfo[]>('/api/admin/ai/providers');
  const find = (id: unknown) => providers.find((p) => p.id === id) ?? providers[0]!;

  return settingsPage(
    'ai',
    'Inteligencia artificial',
    'Elige el proveedor, pega su API key y escoge un modelo de los disponibles en tu cuenta. Cada proveedor guarda su propia clave.',
    (data, ctx) => {
      const info = find(data.provider);
      const keys = (data.apiKeys ?? {}) as Record<string, string>;
      const t = (data.transcription ?? {}) as Record<string, string>;
      const hasKey = (id: string) => !!keys[id] || (id === data.provider && !!data.apiKey && data.apiKey !== '');
      const draft = () => data;

      // Selectores de modelo: comparten la consulta a la API y se recargan si cambia la clave o la URL.
      const pickers: { reload: (refresh?: boolean) => void }[] = [];
      const reloadAll = () => pickers.forEach((p) => p.reload());

      const chatModel = modelPicker({
        label: 'Modelo',
        purpose: 'chat',
        emptyLabel: info.defaultModel ? `Por defecto: ${info.defaultModel}` : 'Elige un modelo',
        get: () => String(data.model ?? ''),
        set: (v) => {
          data.model = v;
          ctx.markDirty();
        },
        draft,
        disabled: !ctx.isAdmin,
        onPick: (m) => {
          // Si la API dice si el modelo ve imágenes, el interruptor se ajusta solo.
          if (m && typeof m.vision === 'boolean' && m.vision !== data.vision) {
            data.vision = m.vision;
            ctx.rerender();
          }
        },
      });
      const classifierModel = modelPicker({
        label: 'Modelo para el filtro de temas (opcional)',
        help: 'Puedes usar uno más barato y rápido del mismo proveedor.',
        purpose: 'chat',
        emptyLabel: 'Mismo modelo de la conversación',
        get: () => String(data.classifierModel ?? ''),
        set: (v) => {
          data.classifierModel = v;
          ctx.markDirty();
        },
        draft,
        disabled: !ctx.isAdmin,
      });
      pickers.push(chatModel, classifierModel);

      // Servicio de transcripción efectivo.
      const autoService = info.transcribes ? info.id : null;
      const service = t.provider === 'auto' ? autoService : t.provider === 'none' ? null : t.provider;
      const serviceInfo = service ? find(service) : null;
      const transcriptionOptions = [
        { value: 'auto', label: info.transcribes ? `Automático (usa ${info.label})` : `Automático: ${info.label} no transcribe audio` },
        ...TRANSCRIPTION_SERVICES.map((id) => ({ value: id, label: `${find(id).label}${hasKey(id) ? '' : ' (falta su API key)'}` })),
        { value: 'none', label: 'Desactivado' },
      ];

      const fields: FieldSpec[] = [
        {
          type: 'select',
          key: 'provider',
          label: 'Proveedor',
          options: providers.map((p) => ({ value: p.id, label: `${p.label}${hasKey(p.id) ? ' · clave guardada' : ''}` })),
          onChange: () => {
            // El modelo y la URL eran del proveedor anterior: se limpian para no mezclar.
            data.model = '';
            data.classifierModel = '';
            data.baseUrl = '';
            ctx.rerender();
          },
        },
        { type: 'custom', render: () => chatModel.el },
        {
          type: 'secret',
          key: `apiKeys.${info.id}`,
          label: info.needsKey ? `API key de ${info.label}` : 'API key (solo si tu servidor la pide)',
          help: info.keyUrl ? `Obtén tu clave en ${info.keyUrl}` : undefined,
          full: true,
          onCommit: reloadAll,
        },
        {
          type: 'url',
          key: 'baseUrl',
          label: info.needsKey ? 'URL base (opcional)' : 'URL base del servidor',
          placeholder: info.baseUrl || 'https://…/v1',
          help: info.needsKey ? 'Déjala vacía salvo que uses un proxy.' : 'Dirección del servidor compatible con OpenAI, terminada en /v1.',
          full: true,
          onCommit: reloadAll,
        },
        { type: 'number', key: 'temperature', label: 'Creatividad (temperatura)', min: 0, max: 1.5, step: 0.1, help: '0.2–0.5 recomendado para ventas: respuestas precisas.' },
        { type: 'number', key: 'maxTokens', label: 'Tokens máximos por respuesta', min: 64, max: 8192 },
        { type: 'custom', render: () => classifierModel.el },
        { type: 'toggle', key: 'vision', label: 'El modelo entiende imágenes', help: 'Se ajusta solo al elegir un modelo cuando la API informa si acepta imágenes.' },
        { type: 'heading', label: 'Transcripción de notas de voz' },
        { type: 'select', key: 'transcription.provider', label: 'Servicio', options: transcriptionOptions, onChange: () => ctx.rerender() },
      ];

      if (t.provider === 'auto' && !autoService) {
        fields.push({
          type: 'custom',
          full: true,
          render: () => alertBox('warning', `${info.label} no transcribe notas de voz. Elige OpenAI, Groq o Gemini (con su API key) para que el bot entienda los audios.`),
        });
      }
      if (service && serviceInfo) {
        if (service !== data.provider) {
          fields.push({
            type: 'secret',
            key: `apiKeys.${service}`,
            label: `API key de ${serviceInfo.label}`,
            help: `Se usa solo para transcribir. ${serviceInfo.keyUrl ? `Obtén tu clave en ${serviceInfo.keyUrl}` : ''}`,
            full: true,
            onCommit: () => transcriptionModel.reload(),
          });
        }
        const transcriptionModel = modelPicker({
          label: 'Modelo de transcripción',
          purpose: 'transcription',
          emptyLabel: `Por defecto: ${service === 'gemini' && t.provider === 'auto' && data.model ? String(data.model) : (serviceInfo.transcriptionModel ?? '')}`,
          get: () => String(t.model ?? ''),
          set: (v) => {
            setPath(data, 'transcription.model', v);
            ctx.markDirty();
          },
          draft,
          disabled: !ctx.isAdmin,
        });
        fields.push({ type: 'custom', render: () => transcriptionModel.el });
      }

      // Respuesta con voz (solo cuando el cliente envía una nota de voz).
      const v = (data.voice ?? {}) as Record<string, string>;
      const voiceAuto = data.provider === 'openai' || data.provider === 'gemini' ? String(data.provider) : null;
      const voiceService = v.provider === 'auto' || !v.provider ? voiceAuto : v.provider === 'none' ? null : v.provider;
      const VOICE: Record<string, { label: string; model: string; voice: string; voiceHelp: string }> = {
        openai: { label: 'OpenAI', model: 'gpt-4o-mini-tts', voice: 'coral', voiceHelp: 'Voces: alloy, ash, ballad, coral, echo, fable, nova, onyx, sage, shimmer, verse, marin, cedar.' },
        gemini: { label: 'Google Gemini', model: 'gemini-3.8-flash-tts', voice: 'Kore', voiceHelp: 'Nombre de la voz de Gemini, por ejemplo Kore o Puck.' },
        elevenlabs: { label: 'ElevenLabs', model: 'eleven_flash_v2_5', voice: 'JBFqnCBsd6RMkjVDRZzb', voiceHelp: 'ID de la voz: cópialo de la biblioteca de voces de ElevenLabs.' },
      };
      fields.push(
        { type: 'heading', label: 'Respuesta con voz' },
        {
          type: 'select',
          key: 'voice.provider',
          label: 'Servicio de voz',
          help: 'Se usa solo si en Comportamiento está activo «Responder con nota de voz».',
          options: [
            { value: 'auto', label: voiceAuto ? `Automático (usa ${info.label})` : `Automático: ${info.label} no genera voz (responde en texto)` },
            { value: 'openai', label: `OpenAI${hasKey('openai') ? '' : ' (falta su API key)'}` },
            { value: 'gemini', label: `Google Gemini${hasKey('gemini') ? '' : ' (falta su API key)'}` },
            { value: 'elevenlabs', label: 'ElevenLabs' },
            { value: 'none', label: 'Desactivado (siempre en texto)' },
          ],
          onChange: () => ctx.rerender(),
        },
      );
      if (voiceService && VOICE[voiceService]) {
        const vi = VOICE[voiceService]!;
        if (voiceService === 'elevenlabs') {
          fields.push({ type: 'secret', key: 'voice.apiKey', label: 'API key de ElevenLabs', help: 'Obtén tu clave en https://elevenlabs.io/app/settings/api-keys', full: true });
        } else if (voiceService !== data.provider) {
          fields.push({ type: 'secret', key: `apiKeys.${voiceService}`, label: `API key de ${vi.label}`, help: 'Se usa para generar la voz.', full: true });
        }
        fields.push(
          { type: 'text', key: 'voice.model', label: 'Modelo de voz', placeholder: vi.model, help: `Vacío = ${vi.model}.` },
          { type: 'text', key: 'voice.voice', label: 'Voz', placeholder: vi.voice, help: vi.voiceHelp },
        );
        if (voiceService === 'gemini') {
          fields.push({ type: 'custom', full: true, render: () => alertBox('info', 'Gemini entrega el audio en WAV: el servidor lo convierte en nota de voz con ffmpeg (ya viene en la imagen de Docker).') });
        }
      }
      return fields;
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
}
