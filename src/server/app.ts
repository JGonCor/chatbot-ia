import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import { ZodError } from 'zod';
import { voiceDir } from '../ai/voice.js';
import { productImagesDir } from '../catalog/images.js';
import { env } from '../env.js';
import { childLogger } from '../logger.js';
import { settings } from '../settings/store.js';
import { loadUser, requireAuth } from './auth.js';
import { adminRouter } from './routes/admin.js';
import { authRouter, webhookRouter, widgetRouter } from './routes/public.js';

const log = childLogger('http');
const here = path.dirname(fileURLToPath(import.meta.url));

/** Carpeta con el panel, el widget y la página de chat compilados. */
function resolvePublicDir(): string {
  const candidates = [path.resolve(here, '../public'), path.resolve(here, '../../dist/public'), path.resolve(process.cwd(), 'dist/public')];
  return candidates.find((d) => fs.existsSync(path.join(d, 'widget.js'))) ?? candidates[candidates.length - 1]!;
}

export function createApp(): express.Express {
  const app = express();
  const publicDir = resolvePublicDir();
  // Un número ("1") es la cantidad de proxies de confianza; como texto, Express lo tomaría como una IP
  // y dejaría de leer X-Forwarded-For: todos los visitantes compartirían un mismo límite de solicitudes.
  if (env.TRUST_PROXY) app.set('trust proxy', env.TRUST_PROXY === 'true' ? 1 : /^\d+$/.test(env.TRUST_PROXY) ? Number(env.TRUST_PROXY) : env.TRUST_PROXY);
  app.disable('x-powered-by');

  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          imgSrc: ["'self'", 'data:', 'blob:', 'https:'],
          styleSrc: ["'self'", "'unsafe-inline'"],
          scriptSrc: ["'self'"],
          connectSrc: ["'self'"],
          // La página /chat puede incrustarse en iframes (WordPress, otros sitios).
          frameAncestors: ['*'],
        },
      },
      crossOriginResourcePolicy: { policy: 'cross-origin' },
      crossOriginEmbedderPolicy: false,
      frameguard: false,
    }),
  );

  app.use(
    express.json({
      limit: '2mb',
      verify: (req, _res, buf) => {
        (req as Request).rawBody = buf;
      },
    }),
  );

  app.get('/health', (_req, res) => res.json({ ok: true, uptime: Math.round(process.uptime()) }));

  // Webhook de Meta (antes de la autenticación).
  app.use('/webhook', webhookRouter());

  // API pública del widget.
  app.use('/api/widget', widgetRouter());

  // Imágenes de productos (públicas, se envían a clientes).
  app.use('/media/products', express.static(productImagesDir, { maxAge: '7d', fallthrough: false }));
  // Notas de voz del bot (nombres aleatorios): se escuchan en el chat web.
  app.use('/media/voice', express.static(voiceDir, { maxAge: '7d', fallthrough: false }));

  // Panel de administración.
  app.use('/api/auth', loadUser, authRouter());
  app.use('/api/admin', loadUser, requireAuth, adminRouter());

  // Archivos estáticos compilados.
  app.get('/widget.js', (_req, res) => {
    res.set({ 'Cache-Control': 'public, max-age=300', 'Access-Control-Allow-Origin': '*' });
    res.sendFile(path.join(publicDir, 'widget.js'));
  });
  app.get('/chat/config.js', (_req, res) => {
    // Configuración mínima para la página de chat alojada (mismo origen, sin script inline por la CSP).
    res.set('Cache-Control', 'no-store');
    res.type('application/javascript').send(`window.CHATBOT_KEY=${JSON.stringify(settings.get('channels').widget.publicKey)};`);
  });
  app.use('/fonts', express.static(path.join(publicDir, 'fonts'), { maxAge: '30d', immutable: true, fallthrough: false }));
  app.get('/chat', (_req, res) => res.sendFile(path.join(publicDir, 'chat', 'index.html')));
  app.use('/chat', express.static(path.join(publicDir, 'chat'), { index: false, maxAge: '1h' }));
  app.use('/admin', express.static(path.join(publicDir, 'admin'), { index: 'index.html', maxAge: '1h' }));
  app.get(/^\/admin(\/.*)?$/, (_req, res) => res.sendFile(path.join(publicDir, 'admin', 'index.html')));
  app.get('/', (_req, res) => res.redirect('/admin'));

  app.use('/api', (_req, res) => res.status(404).json({ error: 'Ruta no encontrada' }));

  // Manejo de errores.
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof ZodError) {
      res.status(400).json({ error: err.issues.map((i) => `${i.path.join('.') || 'dato'}: ${i.message}`).join('; ') });
      return;
    }
    if ((err as { code?: string }).code === 'LIMIT_FILE_SIZE') {
      res.status(413).json({ error: 'El archivo es demasiado grande.' });
      return;
    }
    const status = (err as { status?: number; statusCode?: number }).status ?? (err as { statusCode?: number }).statusCode ?? 500;
    const message = err instanceof Error ? err.message : 'Error interno';
    if (status >= 500) log.error({ err }, 'Error en la petición');
    res.status(status).json({ error: status >= 500 ? 'Error interno del servidor' : message });
  });

  return app;
}
