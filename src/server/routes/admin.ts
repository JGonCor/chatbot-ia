import fs from 'node:fs';
import path from 'node:path';
import { Router, type Request, type Response } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { PROVIDERS, TRANSCRIPTION_MODELS, availableModels, resolveTranscription, testProvider } from '../../ai/index.js';
import { deliver, receive } from '../../bot/engine.js';
import { buildSystemPrompt } from '../../bot/prompt.js';
import { parseCatalogFile, productsToCsv } from '../../catalog/importer.js';
import { autoAssignImages, chatMediaDir, isAllowedImage, productImagePath, storeProductImage } from '../../catalog/images.js';
import { catalog } from '../../catalog/repository.js';
import { channels } from '../../channels/manager.js';
import { pauseForHuman } from '../../channels/whatsapp-cloud.js';
import { conversations, events, leads } from '../../conversations/repository.js';
import { all, get } from '../../db/database.js';
import { env } from '../../env.js';
import { bus } from '../../events.js';
import { knowledge } from '../../knowledge/repository.js';
import { exportBackup, importBackup } from '../../settings/backup.js';
import { chatUpload, incomingFromUpload } from '../uploads.js';
import { AI_PROVIDERS, SECRET_PLACEHOLDER, settingsSchemas, type AiSettings, type SettingsKey } from '../../settings/schema.js';
import { settings } from '../../settings/store.js';
import { requireAdmin, users } from '../auth.js';

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 15 * 1024 * 1024, files: 300 } });

const id = (req: Request) => {
  const n = Number(req.params.id);
  if (!Number.isInteger(n) || n <= 0) throw Object.assign(new Error('ID inválido'), { status: 400 });
  return n;
};

const notFound = (res: Response, what = 'Recurso') => res.status(404).json({ error: `${what} no encontrado.` });

/** Un secreto escrito en el formulario (no vacío ni el marcador de "guardado"). */
const typedSecret = (v: unknown): string | undefined => (typeof v === 'string' && v && v !== SECRET_PLACEHOLDER ? v : undefined);

/**
 * Configuración de IA efectiva con los cambios del formulario aún sin guardar encima.
 * Las claves que no se escribieron se toman de las guardadas.
 */
function draftAi(body: unknown): AiSettings {
  const current = settings.get('ai');
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const merged: Record<string, unknown> = structuredClone(current);
  for (const k of ['provider', 'model', 'baseUrl', 'classifierModel', 'temperature', 'maxTokens', 'vision'] as const) if (k in b) merged[k] = b[k];
  const bt = (b.transcription && typeof b.transcription === 'object' ? b.transcription : {}) as Record<string, unknown>;
  merged.transcription = { ...current.transcription, ...bt, apiKey: typedSecret(bt.apiKey) ?? current.transcription.apiKey };
  const keys: Record<string, string> = { ...current.apiKeys };
  const bk = (b.apiKeys && typeof b.apiKeys === 'object' ? b.apiKeys : {}) as Record<string, unknown>;
  for (const p of AI_PROVIDERS) keys[p] = typedSecret(bk[p]) ?? keys[p] ?? '';
  const provider = (AI_PROVIDERS as readonly string[]).includes(String(merged.provider)) ? String(merged.provider) : current.provider;
  const typed = typedSecret(b.apiKey);
  if (typed) keys[provider] = typed;
  merged.apiKeys = keys;
  const parsed = settingsSchemas.ai.parse(merged);
  return { ...parsed, apiKey: parsed.apiKeys[parsed.provider] };
}

/**
 * La IA cuenta como lista cuando tiene clave (si la necesita) y ya respondió con éxito
 * (una prueba de conexión o un mensaje real) después del último cambio de configuración.
 */
function aiWorks(ai: AiSettings): boolean {
  if (PROVIDERS[ai.provider].needsKey && !ai.apiKey) return false;
  const changed = get<{ updated_at: string }>("SELECT updated_at FROM settings WHERE key = 'ai'")?.updated_at;
  const since = (changed ?? '0000-00-00').slice(0, 10);
  return !!get('SELECT 1 FROM ai_usage WHERE provider = ? AND day >= ? AND requests > 0 LIMIT 1', ai.provider, since);
}

export function adminRouter(): Router {
  const r = Router();

  // ------------------------------------------------------------------ Resumen
  r.get('/overview', (_req, res) => {
    const since7 = new Date(Date.now() - 7 * 86400_000).toISOString();
    const today = new Date().toISOString().slice(0, 10);
    const count = (sql: string, ...p: string[]) => get<{ n: number }>(sql, ...p)?.n ?? 0;
    const ai = settings.get('ai');
    const business = settings.get('business');
    const status = channels.status();
    const usage = all<{ day: string; requests: number; input_tokens: number; output_tokens: number }>(
      'SELECT day, SUM(requests) requests, SUM(input_tokens) input_tokens, SUM(output_tokens) output_tokens FROM ai_usage WHERE day >= ? GROUP BY day ORDER BY day',
      new Date(Date.now() - 30 * 86400_000).toISOString().slice(0, 10),
    );
    const daily = all<{ day: string; n: number }>(
      "SELECT substr(created_at, 1, 10) day, COUNT(*) n FROM messages WHERE direction = 'in' AND created_at >= ? GROUP BY day ORDER BY day",
      new Date(Date.now() - 14 * 86400_000).toISOString(),
    );
    res.json({
      stats: {
        conversations: count("SELECT COUNT(*) n FROM conversations WHERE channel != 'test'"),
        activeToday: count("SELECT COUNT(*) n FROM conversations WHERE channel != 'test' AND last_message_at >= ?", today),
        messagesToday: count("SELECT COUNT(*) n FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE c.channel != 'test' AND m.created_at >= ?", today),
        waitingHuman: count("SELECT COUNT(*) n FROM conversations WHERE status = 'human'"),
        newLeads: count("SELECT COUNT(*) n FROM leads WHERE status = 'new'"),
        guardrailHits7d: count("SELECT COUNT(*) n FROM events WHERE type = 'guardrail' AND created_at >= ?", since7),
        handoffs7d: count("SELECT COUNT(*) n FROM events WHERE type = 'handoff' AND created_at >= ?", since7),
        products: catalog.count(),
      },
      daily,
      usage,
      channels: status,
      checklist: [
        { id: 'business', label: 'Datos del negocio', done: business.name !== 'Mi Negocio' && !!business.description },
        { id: 'ai', label: 'Proveedor de IA conectado', done: aiWorks(ai), hint: aiWorks(ai) ? undefined : 'Pulsa "Probar conexión" en Inteligencia artificial.' },
        { id: 'catalog', label: 'Catálogo de productos', done: catalog.count() > 0 },
        { id: 'channel', label: 'Canal conectado (WhatsApp o widget)', done: ['connected', 'ready'].includes(status.whatsapp.state) || settings.get('channels').widget.enabled },
        { id: 'publicUrl', label: 'URL pública (PUBLIC_URL)', done: !!env.PUBLIC_URL },
      ],
    });
  });

  // ------------------------------------------------------------------ Tiempo real (SSE)
  r.get('/stream', (req, res) => {
    res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.flushHeaders();
    const send = (event: string, data: unknown) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    send('hello', { ok: true });
    const offs = [
      bus.onEvent('message', (p) => send('message', p)),
      bus.onEvent('conversation', (p) => send('conversation', p)),
      bus.onEvent('channel', (p) => send('channel', p)),
    ];
    const ping = setInterval(() => res.write(': ping\n\n'), 25_000);
    req.on('close', () => {
      clearInterval(ping);
      offs.forEach((off) => off());
    });
  });

  // ------------------------------------------------------------------ Configuración
  r.get('/settings/:key', (req, res) => {
    const key = req.params.key as SettingsKey;
    if (!(key in settingsSchemas)) return notFound(res, 'Sección');
    res.json(settings.forAdmin(key));
  });

  r.put('/settings/:key', requireAdmin, (req, res) => {
    const key = req.params.key as SettingsKey;
    if (!(key in settingsSchemas)) return notFound(res, 'Sección');
    settings.set(key, req.body);
    res.json(settings.forAdmin(key));
  });

  r.get('/ai/providers', (_req, res) =>
    res.json(Object.values(PROVIDERS).map((p) => ({ ...p, transcriptionModel: p.id in TRANSCRIPTION_MODELS ? TRANSCRIPTION_MODELS[p.id as keyof typeof TRANSCRIPTION_MODELS].defaultModel : null }))),
  );

  r.post('/ai/test', requireAdmin, async (req, res) => {
    // Prueba con lo que hay en el formulario; si la key viene oculta se usa la guardada.
    res.json(await testProvider(draftAi(req.body)));
  });

  /**
   * Modelos disponibles en la cuenta del proveedor (o sugerencias si la API no responde).
   * Los administradores pueden consultar con valores del formulario sin guardar; el resto,
   * solo con la configuración guardada (para no enviar la clave a otra URL).
   */
  r.post('/ai/models', async (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const purpose = body.purpose === 'transcription' ? 'transcription' : 'chat';
    const ai = req.user?.role === 'admin' ? draftAi(body.draft) : settings.get('ai');
    const list = await availableModels(ai, purpose, { refresh: body.refresh === true });
    const transcription = resolveTranscription(ai);
    res.json({ ...list, provider: purpose === 'transcription' ? (transcription?.provider ?? null) : ai.provider });
  });

  r.get('/prompt-preview', (req, res) => {
    const channel = req.query.channel === 'web' ? 'web' : 'whatsapp';
    res.json({
      prompt: buildSystemPrompt({ business: settings.get('business'), bot: settings.get('bot'), guardrails: settings.get('guardrails'), channel }),
    });
  });

  // ------------------------------------------------------------------ Catálogo
  r.get('/products', (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q : undefined;
    const category = typeof req.query.category === 'string' && req.query.category ? req.query.category : undefined;
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(200, Number(req.query.limit) || 50);
    const result = catalog.list({ q, category, limit, offset: (page - 1) * limit });
    res.json({ ...result, items: result.items.map((p) => ({ ...p, imageUrl: productImagePath(p) })), page, limit, categories: catalog.categories() });
  });

  r.post('/products', requireAdmin, (req, res) => res.status(201).json(catalog.create(req.body)));
  r.put('/products/:id', requireAdmin, (req, res) => {
    const p = catalog.update(id(req), req.body);
    return p ? res.json(p) : notFound(res, 'Producto');
  });
  r.delete('/products/:id', requireAdmin, (req, res) => (catalog.remove(id(req)) ? res.json({ ok: true }) : notFound(res, 'Producto')));
  r.delete('/products', requireAdmin, (_req, res) => res.json({ deleted: catalog.removeAll() }));

  r.get('/products/export', (_req, res) => {
    res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="catalogo.csv"' });
    res.send(productsToCsv(catalog.all()));
  });

  r.post('/products/import', requireAdmin, upload.single('file'), async (req, res) => {
    if (!req.file) return res.status(400).json({ error: 'Adjunta un archivo .xlsx, .csv o .json' });
    const mode = z.enum(['append', 'replace', 'upsert']).catch('upsert').parse(req.body?.mode);
    const { items, unknownHeaders } = await parseCatalogFile(req.file.buffer, req.file.originalname);
    const result = catalog.bulkInsert(items, mode);
    res.json({ ...result, unknownHeaders, total: items.length });
  });

  r.post('/products/:id/image', requireAdmin, upload.single('image'), (req, res) => {
    const product = catalog.get(id(req));
    if (!product) return notFound(res, 'Producto');
    if (!req.file) return res.status(400).json({ error: 'Adjunta una imagen' });
    const stored = storeProductImage(req.file.buffer, req.file.originalname);
    catalog.setImage(product.id, stored);
    res.json({ image: stored, imageUrl: productImagePath({ image: stored }) });
  });

  r.post('/products/images/bulk', requireAdmin, upload.array('images', 300), (req, res) => {
    const files = (req.files as Express.Multer.File[] | undefined) ?? [];
    const valid = files.filter((f) => isAllowedImage(f.originalname));
    const stored = valid.map((f) => ({ originalName: f.originalname, stored: storeProductImage(f.buffer, f.originalname) }));
    const results = autoAssignImages(stored, { overwrite: req.body?.overwrite === 'true' });
    res.json({ results, skipped: files.length - valid.length });
  });

  // ------------------------------------------------------------------ Base de conocimiento
  r.get('/knowledge', (_req, res) => res.json(knowledge.list()));
  r.post('/knowledge', requireAdmin, (req, res) => res.status(201).json(knowledge.create(req.body)));
  r.put('/knowledge/:id', requireAdmin, (req, res) => {
    const k = knowledge.update(id(req), req.body);
    return k ? res.json(k) : notFound(res, 'Entrada');
  });
  r.delete('/knowledge/:id', requireAdmin, (req, res) => (knowledge.remove(id(req)) ? res.json({ ok: true }) : notFound(res, 'Entrada')));

  // ------------------------------------------------------------------ Conversaciones
  r.get('/conversations', (req, res) => {
    const str = (v: unknown) => (typeof v === 'string' && v ? v : undefined);
    // "Asignadas a mí": asesores ligados al usuario por correo, o con su mismo nombre.
    const me = req.user!;
    const advisors =
      req.query.mine === '1'
        ? settings
            .get('business')
            .advisors.filter((a) => (a.userEmail && a.userEmail === me.email.toLowerCase()) || a.name.trim().toLowerCase() === me.name.trim().toLowerCase())
            .map((a) => a.name)
        : undefined;
    res.json(conversations.list({ status: str(req.query.status), channel: str(req.query.channel), q: str(req.query.q), advisors, limit: 100 }));
  });

  r.get('/conversations/:id', (req, res) => {
    const conv = conversations.get(id(req));
    if (!conv) return notFound(res, 'Conversación');
    const afterId = Number(req.query.after) || undefined;
    res.json({ conversation: conv, messages: conversations.messages(conv.id, { afterId, limit: 300 }) });
  });

  r.post('/conversations/:id/read', (req, res) => {
    conversations.markRead(id(req));
    res.json({ ok: true });
  });

  r.post('/conversations/:id/messages', async (req, res) => {
    const conv = conversations.get(id(req));
    if (!conv) return notFound(res, 'Conversación');
    const text = z.string().trim().min(1).max(4000).parse(req.body?.text);
    if (conv.status === 'bot' && req.body?.pause !== false) pauseForHuman(conv);
    const [message] = await deliver(conversations.get(conv.id)!, [{ type: 'text', text }], 'agent');
    res.json({ message });
  });

  r.post('/conversations/:id/status', (req, res) => {
    const conv = conversations.get(id(req));
    if (!conv) return notFound(res, 'Conversación');
    const status = z.enum(['bot', 'human', 'closed']).parse(req.body?.status);
    if (status === 'human') pauseForHuman(conv);
    else conversations.setStatus(conv.id, status);
    res.json(conversations.get(conv.id));
  });

  r.delete('/conversations/:id', requireAdmin, (req, res) => (conversations.remove(id(req)) ? res.json({ ok: true }) : notFound(res, 'Conversación')));

  r.get('/media/chat/:file', (req, res) => {
    const file = path.join(chatMediaDir, path.basename(String(req.params.file)));
    if (!fs.existsSync(file)) return notFound(res, 'Archivo');
    res.sendFile(file);
  });

  // ------------------------------------------------------------------ Leads
  r.get('/leads', (req, res) => res.json(leads.list(typeof req.query.status === 'string' && req.query.status ? req.query.status : undefined)));
  r.patch('/leads/:id', (req, res) => {
    const status = z.enum(['new', 'contacted', 'won', 'lost']).parse(req.body?.status);
    return leads.setStatus(id(req), status) ? res.json({ ok: true }) : notFound(res, 'Lead');
  });
  r.delete('/leads/:id', (req, res) => (leads.remove(id(req)) ? res.json({ ok: true }) : notFound(res, 'Lead')));
  r.get('/leads/export', (_req, res) => {
    const rows = leads.list();
    const esc = (v: unknown) => {
      const s = v === null || v === undefined ? '' : String(v);
      return /[",;\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const csv = ['fecha,nombre,telefono,correo,interes,notas,estado,canal', ...rows.map((l) => [l.created_at, l.name, l.phone, l.email, l.interest, l.notes, l.status, l.channel].map(esc).join(','))].join('\r\n');
    res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="clientes-potenciales.csv"' });
    res.send('﻿' + csv);
  });

  // ------------------------------------------------------------------ Registro de eventos
  r.get('/logs', (req, res) => res.json(events.list(typeof req.query.type === 'string' && req.query.type ? req.query.type : undefined)));

  // ------------------------------------------------------------------ Canales
  r.get('/channels/status', (_req, res) => {
    const ch = settings.get('channels');
    const base = (env.PUBLIC_URL ?? '').replace(/\/$/, '');
    res.json({
      ...channels.status(),
      webhookUrl: base ? `${base}/webhook/whatsapp` : null,
      verifyToken: ch.whatsapp.cloud.verifyToken,
      publicUrl: base || null,
      widget: { enabled: ch.widget.enabled, publicKey: ch.widget.publicKey },
    });
  });
  r.post('/channels/whatsapp/restart', requireAdmin, async (_req, res) => {
    await channels.restartWhatsApp();
    res.json(channels.status());
  });
  r.post('/channels/whatsapp/pairing-code', requireAdmin, async (req, res) => {
    const phone = z.string().trim().min(6).max(30).parse(req.body?.phone);
    try {
      res.json(await channels.requestPairingCode(phone));
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });
  r.post('/channels/whatsapp/logout', requireAdmin, async (_req, res) => {
    await channels.logoutWhatsApp();
    res.json(channels.status());
  });

  // ------------------------------------------------------------------ Consola de pruebas
  r.post('/playground', async (req, res) => {
    const text = z.string().trim().min(1).max(2000).parse(req.body?.text);
    const externalId = `admin-${req.user!.id}`;
    if (req.body?.reset) {
      const existing = conversations.find('test', externalId);
      if (existing) conversations.remove(existing.id);
    }
    const result = await receive({ channel: 'test', externalId, name: req.user!.name, type: 'text', text }, { debounceMs: 0 });
    res.json(result);
  });
  r.post('/playground/upload', chatUpload.single('file'), async (req, res) => {
    if (!req.file) return res.status(400).json({ error: 'Falta el archivo.' });
    const text = z.string().trim().max(2000).optional().parse(req.body?.text);
    const { type, media } = incomingFromUpload(req.file);
    const result = await receive({ channel: 'test', externalId: `admin-${req.user!.id}`, name: req.user!.name, type, text: type === 'audio' ? null : text || null, media }, { debounceMs: 0 });
    res.json(result);
  });
  r.post('/playground/reset', (req, res) => {
    const existing = conversations.find('test', `admin-${req.user!.id}`);
    if (existing) conversations.remove(existing.id);
    res.json({ ok: true });
  });

  // ------------------------------------------------------------------ Usuarios
  r.get('/users', requireAdmin, (_req, res) => res.json(users.list()));
  r.post('/users', requireAdmin, (req, res) => {
    const body = z
      .object({ email: z.email('Correo inválido'), name: z.string().trim().min(1), password: z.string().min(8, 'Mínimo 8 caracteres'), role: z.enum(['admin', 'agent']) })
      .parse(req.body);
    res.status(201).json(users.create(body.email, body.name, body.password, body.role));
  });
  r.put('/users/:id/password', requireAdmin, (req, res) => {
    users.setPassword(id(req), z.string().min(8, 'Mínimo 8 caracteres').parse(req.body?.password));
    res.json({ ok: true });
  });
  r.delete('/users/:id', requireAdmin, (req, res) => {
    const target = id(req);
    if (target === req.user!.id) return res.status(400).json({ error: 'No puedes eliminar tu propio usuario.' });
    return users.remove(target) ? res.json({ ok: true }) : notFound(res, 'Usuario');
  });

  // ------------------------------------------------------------------ Respaldo
  r.get('/backup', requireAdmin, (_req, res) => {
    res.set('Content-Disposition', `attachment; filename="chatbot-respaldo-${new Date().toISOString().slice(0, 10)}.json"`);
    res.json(exportBackup());
  });
  r.post('/backup', requireAdmin, upload.single('file'), (req, res) => {
    if (!req.file) return res.status(400).json({ error: 'Adjunta el archivo de respaldo (.json)' });
    res.json(importBackup(JSON.parse(req.file.buffer.toString('utf8'))));
  });

  return r;
}
