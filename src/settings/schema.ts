import { z } from 'zod';

const str = (d = '') => z.string().trim().default(d);
const strList = () => z.array(z.string().trim()).default([]).transform((l) => l.filter(Boolean));

// ---------------------------------------------------------------------------
// Negocio: todo lo que el bot sabe del cliente.
// ---------------------------------------------------------------------------
export const locationSchema = z.object({
  name: str(),
  address: str(),
  city: str(),
  hours: str(),
  mapsUrl: str(),
});

export const advisorSchema = z.object({
  name: z.string().trim().min(1),
  /** Número en formato internacional sin "+" (ej: 573001234567). */
  phone: z
    .string()
    .default('')
    .transform((v) => v.replace(/\D/g, '')),
  active: z.boolean().default(true),
  /** Correo del usuario del panel que atiende como este asesor (opcional). */
  userEmail: z
    .string()
    .trim()
    .default('')
    .transform((v) => v.toLowerCase()),
  notes: str(),
});

export const businessSchema = z.object({
  name: str('Mi Negocio'),
  description: str(),
  industry: str(),
  website: str(),
  phone: str(),
  email: str(),
  country: str('Colombia'),
  currency: str('COP'),
  language: str('es'),
  timezone: str('America/Bogota'),
  hours: str(),
  locations: z.array(locationSchema).default([]),
  paymentMethods: strList(),
  shipping: str(),
  /** Reglas y políticas de negocio en lenguaje natural (crédito, garantías, devoluciones…). */
  rules: strList(),
  advisors: z.array(advisorSchema).default([]),
});

// ---------------------------------------------------------------------------
// Comportamiento del asistente.
// ---------------------------------------------------------------------------
export const botSchema = z.object({
  assistantName: str('Asistente'),
  tone: str('amable, cercano y profesional'),
  welcomeMessage: str('¡Hola! Soy el asistente virtual. ¿En qué te puedo ayudar hoy?'),
  /** Opciones rápidas que se muestran al saludar (botones en web, lista numerada en WhatsApp). */
  quickReplies: strList(),
  extraInstructions: str(),
  showPrices: z.boolean().default(true),
  useEmojis: z.boolean().default(false),
  maxReplyChars: z.coerce.number().int().min(100).max(4000).default(700),
  captureLeads: z.boolean().default(true),
  handoff: z
    .object({
      enabled: z.boolean().default(true),
      /** link: comparte el WhatsApp del asesor. inbox: el equipo responde en el mismo chat (panel o app WhatsApp Business). */
      mode: z.enum(['link', 'inbox']).default('link'),
      strategy: z.enum(['round_robin', 'random']).default('round_robin'),
      /** Plantilla: {advisor} = nombre, {link} = enlace de WhatsApp. */
      message: str('Te comunico con {advisor}, que te atenderá personalmente: {link}'),
      noAdvisorsMessage: str('Un asesor de nuestro equipo te responderá en este mismo chat lo antes posible.'),
      /** Horas que el bot queda en pausa en esa conversación después de pasar a un humano. */
      pauseHours: z.coerce.number().min(0).max(720).default(12),
      /** Situaciones en las que el bot debe derivar a un humano. */
      triggers: strList(),
    })
    .prefault({}),
  /** Espera (ms) para agrupar mensajes seguidos del usuario antes de responder. */
  debounceMs: z.coerce.number().int().min(0).max(15000).default(2500),
  historyMessages: z.coerce.number().int().min(2).max(60).default(16),
  audioEnabled: z.boolean().default(true),
  imagesEnabled: z.boolean().default(true),
  /** Leer archivos que envía el cliente (PDF, Word, Excel y texto). */
  documentsEnabled: z.boolean().default(true),
  /** Responder con nota de voz cuando el cliente envía una nota de voz (si hay servicio de voz). */
  voiceReplies: z.boolean().default(false),
  errorMessage: str('Tuve un problema técnico. ¿Puedes intentarlo de nuevo en un momento?'),
});

// ---------------------------------------------------------------------------
// Guardarraíles: que el bot no hable de temas ajenos al negocio.
// ---------------------------------------------------------------------------
export const guardrailsSchema = z.object({
  /** strict: solo temas del negocio. balanced: permite charla breve y cortesía. open: sin restricción de tema. */
  mode: z.enum(['strict', 'balanced', 'open']).default('strict'),
  /** Temas permitidos además del catálogo y la información del negocio. */
  allowedTopics: strList(),
  /** Temas que nunca debe tratar aunque el usuario insista. */
  forbiddenTopics: strList(),
  offTopicReply: str('Solo puedo ayudarte con temas de nuestro negocio: productos, precios, pagos, envíos y atención. ¿En qué te ayudo?'),
  /** Clasificador previo con IA que filtra mensajes fuera de tema antes de responder. */
  classifier: z.boolean().default(true),
  /** Expresiones (texto o /regex/) que se bloquean sin llamar a la IA. */
  blockedPatterns: strList(),
  blockedReply: str('No puedo ayudarte con eso. ¿Te puedo ayudar con algo de nuestros productos o servicios?'),
  injectionProtection: z.boolean().default(true),
  /** Dominios a los que el bot puede enlazar. Los del negocio se añaden solos. */
  allowedLinkDomains: strList(),
  rateLimitPerMinute: z.coerce.number().int().min(1).max(120).default(10),
  dailyMessageLimit: z.coerce.number().int().min(1).max(5000).default(200),
  rateLimitReply: str('Estás enviando muchos mensajes seguidos. Espera un momento, por favor.'),
});

// ---------------------------------------------------------------------------
// Proveedor de IA.
// ---------------------------------------------------------------------------
export const AI_PROVIDERS = [
  'openai',
  'anthropic',
  'gemini',
  'openrouter',
  'groq',
  'deepseek',
  'mistral',
  'xai',
  'ollama',
  'openai_compatible',
] as const;
export type AiProviderId = (typeof AI_PROVIDERS)[number];

/** Proveedores que funcionan sin API key (servidores propios). */
export const KEYLESS_PROVIDERS: readonly AiProviderId[] = ['ollama', 'openai_compatible'];

/** Servicios que transcriben notas de voz. */
export const TRANSCRIPTION_PROVIDERS = ['openai', 'groq', 'gemini'] as const;
export type TranscriptionProviderId = (typeof TRANSCRIPTION_PROVIDERS)[number];

export const aiSchema = z.object({
  provider: z.enum(AI_PROVIDERS).default('openai'),
  /**
   * Clave efectiva del proveedor elegido. Se calcula al leer desde `apiKeys` y se acepta
   * al guardar por compatibilidad (se guarda en `apiKeys[provider]`).
   */
  apiKey: str(),
  /** Una clave por proveedor: cambiar de proveedor no mezcla claves ajenas. */
  apiKeys: z.object(Object.fromEntries(AI_PROVIDERS.map((p) => [p, str()])) as Record<AiProviderId, ReturnType<typeof str>>).prefault({}),
  model: str(),
  /** Solo para ollama / openai_compatible o para usar un proxy. */
  baseUrl: str(),
  /** Modelo más económico para el clasificador de temas (opcional). */
  classifierModel: str(),
  temperature: z.coerce.number().min(0).max(1.5).default(0.4),
  maxTokens: z.coerce.number().int().min(64).max(8192).default(800),
  vision: z.boolean().default(true),
  transcription: z
    .object({
      /** auto: usa el mismo proveedor si puede transcribir. */
      provider: z.enum(['auto', 'openai', 'groq', 'gemini', 'none']).default('auto'),
      apiKey: str(),
      model: str(),
    })
    .prefault({}),
  /** Servicio para responder con voz. auto: usa el proveedor principal si es OpenAI o Gemini. */
  voice: z
    .object({
      provider: z.enum(['auto', 'openai', 'gemini', 'elevenlabs', 'none']).default('auto'),
      /** Solo para ElevenLabs (OpenAI y Gemini usan la clave guardada de ese proveedor). */
      apiKey: str(),
      model: str(),
      voice: str(),
    })
    .prefault({}),
});

// ---------------------------------------------------------------------------
// Canales.
// ---------------------------------------------------------------------------
export const WHATSAPP_MODES = ['off', 'qr', 'cloud', 'coexistence'] as const;
export type WhatsAppMode = (typeof WHATSAPP_MODES)[number];

export const channelsSchema = z.object({
  whatsapp: z
    .object({
      mode: z.enum(WHATSAPP_MODES).default('off'),
      /** Usar botones/listas interactivas en la API oficial. */
      interactive: z.boolean().default(true),
      /** Pausar el bot cuando un humano responde desde el teléfono / app de WhatsApp Business. */
      pauseOnHumanReply: z.boolean().default(true),
      cloud: z
        .object({
          phoneNumberId: str(),
          businessAccountId: str(),
          accessToken: str(),
          appSecret: str(),
          verifyToken: str(),
          graphVersion: str('v23.0'),
        })
        .prefault({}),
    })
    .prefault({}),
  widget: z
    .object({
      enabled: z.boolean().default(true),
      publicKey: str(),
      /** Dominios autorizados para incrustar el widget. Vacío = cualquiera. */
      allowedOrigins: strList(),
      title: str('Asistente virtual'),
      subtitle: str('Normalmente respondemos al instante'),
      primaryColor: z
        .string()
        .regex(/^#[0-9a-fA-F]{6}$/)
        .default('#4f46e5'),
      position: z.enum(['right', 'left']).default('right'),
      avatarUrl: str(),
      launcherLabel: str('¿Te ayudo?'),
      openOnLoad: z.boolean().default(false),
    })
    .prefault({}),
});

export const settingsSchemas = {
  business: businessSchema,
  bot: botSchema,
  guardrails: guardrailsSchema,
  ai: aiSchema,
  channels: channelsSchema,
} as const;

export type SettingsKey = keyof typeof settingsSchemas;
export type BusinessSettings = z.infer<typeof businessSchema>;
export type BotSettings = z.infer<typeof botSchema>;
export type GuardrailSettings = z.infer<typeof guardrailsSchema>;
export type AiSettings = z.infer<typeof aiSchema>;
export type ChannelSettings = z.infer<typeof channelsSchema>;
export type SettingsMap = { [K in SettingsKey]: z.infer<(typeof settingsSchemas)[K]> };

/** Campos que se guardan cifrados y nunca se devuelven en claro al panel. */
export const SECRET_PATHS: Record<SettingsKey, string[]> = {
  business: [],
  bot: [],
  guardrails: [],
  ai: ['apiKey', 'transcription.apiKey', 'voice.apiKey', ...AI_PROVIDERS.map((p) => `apiKeys.${p}`)],
  channels: ['whatsapp.cloud.accessToken', 'whatsapp.cloud.appSecret'],
};

export const SECRET_PLACEHOLDER = '__secreto_guardado__';
