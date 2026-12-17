import { Router, type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import { receive } from '../../bot/engine.js';
import { channels } from '../../channels/manager.js';
import { verifySignature, type WebhookBody } from '../../channels/whatsapp-cloud.js';
import { conversations, events, type Message } from '../../conversations/repository.js';
import { safeEqual } from '../../lib/crypto.js';
import { childLogger } from '../../logger.js';
import { settings } from '../../settings/store.js';
import { createSession, destroySession, requireAuth, users } from '../auth.js';
import { rateLimit } from '../rate-limit.js';
import { chatUpload, incomingFromUpload } from '../uploads.js';

const log = childLogger('http');

// ---------------------------------------------------------------------------
// Autenticación del panel
// ---------------------------------------------------------------------------
export function authRouter(): Router {
  const r = Router();
  const loginLimiter = rateLimit({ windowMs: 15 * 60_000, max: 10, message: 'Demasiados intentos. Espera 15 minutos.' });

  r.post('/login', loginLimiter, (req, res) => {
    const body = z.object({ email: z.string().min(3), password: z.string().min(1) }).parse(req.body);
    const user = users.verify(body.email, body.password);
    if (!user) {
      events.log('auth', { action: 'login_fallido', email: body.email, ip: req.ip });
      return res.status(401).json({ error: 'Correo o contraseña incorrectos.' });
    }
    createSession(res, user.id);
    res.json({ user });
  });

  r.post('/logout', (req, res) => {
    destroySession(req, res);
    res.json({ ok: true });
  });

  r.get('/me', (req, res) => (req.user ? res.json({ user: req.user }) : res.status(401).json({ error: 'Sin sesión' })));

  r.put('/password', requireAuth, (req, res) => {
    const body = z.object({ current: z.string(), password: z.string().min(8, 'Mínimo 8 caracteres') }).parse(req.body);
    if (!users.verify(req.user!.email, body.current)) return res.status(400).json({ error: 'La contraseña actual no es correcta.' });
    users.setPassword(req.user!.id, body.password);
    createSession(res, req.user!.id);
    res.json({ ok: true });
  });

  return r;
}

// ---------------------------------------------------------------------------
// API pública del widget web
// ---------------------------------------------------------------------------
function originAllowed(origin: string | undefined, allowed: string[]): boolean {
  if (allowed.length === 0) return true;
  if (!origin) return false;
  try {
    const host = new URL(origin).hostname;
    return allowed.some((a) => {
      const d = a.replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/^\*\./, '');
      return host === d || host.endsWith(`.${d}`);
    });
  } catch {
    return false;
  }
}

function widgetGuard(req: Request, res: Response, next: NextFunction): void {
  const w = settings.get('channels').widget;
  const origin = req.get('origin');
  // CORS: el widget se incrusta en otros dominios.
  if (origin && originAllowed(origin, w.allowedOrigins)) {
    res.set({ 'Access-Control-Allow-Origin': origin, Vary: 'Origin', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS' });
  }
  if (req.method === 'OPTIONS') {
    res.sendStatus(204);
    return;
  }
  if (!w.enabled) {
    res.status(403).json({ error: 'El chat web está desactivado.' });
    return;
  }
  const key = String(req.query.key ?? (req.body as { key?: string } | undefined)?.key ?? '');
  if (!key || !safeEqual(key, w.publicKey)) {
    res.status(401).json({ error: 'Clave del widget inválida.' });
    return;
  }
  // Las peticiones de páginas de terceros deben venir de un dominio autorizado.
  let sameOrigin = false;
  try {
    sameOrigin = !!origin && new URL(origin).host === req.get('host');
  } catch {
    sameOrigin = false;
  }
  if (origin && !sameOrigin && !originAllowed(origin, w.allowedOrigins)) {
    res.status(403).json({ error: 'Dominio no autorizado para este chat.' });
    return;
  }
  next();
}

const visitorId = z.string().regex(/^[A-Za-z0-9_-]{8,64}$/, 'Identificador de visitante inválido');

const publicMessage = (m: Message) => ({
  id: m.id,
  from: m.direction === 'in' ? 'user' : m.author === 'agent' ? 'agent' : 'bot',
  type: m.type,
  text: m.text,
  mediaUrl: m.media_url && m.media_url.startsWith('/media/') ? m.media_url : m.media_url?.startsWith('http') ? m.media_url : null,
  quickReplies: (() => {
    try {
      return m.meta ? ((JSON.parse(m.meta) as { quickReplies?: string[] }).quickReplies ?? []) : [];
    } catch {
      return [];
    }
  })(),
  createdAt: m.created_at,
});

export function widgetRouter(): Router {
  const r = Router();
  r.use(widgetGuard);
  const limiter = rateLimit({ windowMs: 60_000, max: 30 });

  r.get('/config', (_req, res) => {
    const w = settings.get('channels').widget;
    const bot = settings.get('bot');
    const business = settings.get('business');
    res.json({
      title: w.title || business.name,
      subtitle: w.subtitle,
      primaryColor: w.primaryColor,
      position: w.position,
      avatarUrl: w.avatarUrl,
      launcherLabel: w.launcherLabel,
      openOnLoad: w.openOnLoad,
      welcomeMessage: bot.welcomeMessage,
      quickReplies: bot.quickReplies,
      businessName: business.name,
    });
  });

  r.get('/messages', (req, res) => {
    const vid = visitorId.parse(req.query.visitorId);
    const conv = conversations.find('web', vid);
    if (!conv) return res.json({ messages: [], status: 'bot' });
    const after = Number(req.query.after) || undefined;
    res.json({ messages: conversations.messages(conv.id, { afterId: after, limit: 100 }).map(publicMessage), status: conv.status });
  });

  r.post('/messages', limiter, async (req, res) => {
    const body = z.object({ visitorId, text: z.string().trim().min(1).max(2000), name: z.string().trim().max(80).optional(), page: z.string().max(500).optional() }).parse(req.body);
    const result = await receive({ channel: 'web', externalId: body.visitorId, name: body.name ?? null, type: 'text', text: body.text }, { debounceMs: 0 });
    const conv = conversations.find('web', body.visitorId);
    res.json({ messages: result.messages.map(publicMessage), status: conv?.status ?? 'bot' });
  });

  // Foto, nota de voz o archivo (multipart: file, visitorId, text opcional).
  const uploadLimiter = rateLimit({ windowMs: 60_000, max: 8, message: 'Estás enviando muchos archivos seguidos. Espera un momento.' });
  r.post('/messages/upload', uploadLimiter, chatUpload.single('file'), async (req, res) => {
    const body = z.object({ visitorId, text: z.string().trim().max(2000).optional(), name: z.string().trim().max(80).optional() }).parse(req.body);
    if (!req.file) return res.status(400).json({ error: 'Falta el archivo.' });
    const { type, media } = incomingFromUpload(req.file);
    const result = await receive({ channel: 'web', externalId: body.visitorId, name: body.name ?? null, type, text: type === 'audio' ? null : body.text || null, media }, { debounceMs: 0 });
    const conv = conversations.find('web', body.visitorId);
    res.json({ messages: result.messages.map(publicMessage), status: conv?.status ?? 'bot' });
  });

  return r;
}

// ---------------------------------------------------------------------------
// Webhook de la API oficial de WhatsApp (Cloud API y coexistencia)
// ---------------------------------------------------------------------------
export function webhookRouter(): Router {
  const r = Router();

  r.get('/whatsapp', (req, res) => {
    const token = settings.get('channels').whatsapp.cloud.verifyToken;
    if (req.query['hub.mode'] === 'subscribe' && token && typeof req.query['hub.verify_token'] === 'string' && safeEqual(req.query['hub.verify_token'], token)) {
      return res.status(200).send(String(req.query['hub.challenge'] ?? ''));
    }
    res.sendStatus(403);
  });

  r.post('/whatsapp', (req, res) => {
    const cfg = settings.get('channels').whatsapp;
    if (!verifySignature(req.rawBody ?? Buffer.alloc(0), req.get('x-hub-signature-256'), cfg.cloud.appSecret)) {
      log.warn('Firma de webhook inválida');
      return res.sendStatus(401);
    }
    // Meta exige responder rápido: se procesa en segundo plano.
    res.sendStatus(200);
    const adapter = channels.cloudAdapter();
    if (!adapter) return;
    void adapter.handleWebhook(req.body as WebhookBody).catch((err: unknown) => log.error({ err }, 'Error procesando webhook'));
  });

  return r;
}
