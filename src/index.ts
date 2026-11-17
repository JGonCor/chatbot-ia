import path from 'node:path';
import crypto from 'node:crypto';
import { env } from './env.js';
import { logger } from './logger.js';
import './db/database.js';
import { settings } from './settings/store.js';
import { loadSeedDir } from './settings/backup.js';
import { channels } from './channels/manager.js';
import { events } from './conversations/repository.js';
import { cleanupSessions, users } from './server/auth.js';
import { createApp } from './server/app.js';

async function bootstrap(): Promise<void> {
  // 1) Primer arranque: carga la plantilla semilla (negocio de ejemplo, catálogo y FAQ).
  if (!settings.isConfigured('business')) {
    const seedDir = path.resolve(process.cwd(), env.SEED_DIR ?? 'config/seed');
    logger.info({ seedDir }, 'Primer arranque: cargando plantilla inicial');
    await loadSeedDir(seedDir).catch((err: unknown) => logger.error({ err }, 'No se pudo cargar la plantilla inicial'));
  }
  settings.ensureGenerated();

  // 2) Usuario administrador inicial.
  if (users.count() === 0) {
    const email = env.ADMIN_EMAIL ?? 'admin@localhost';
    const password = env.ADMIN_PASSWORD ?? crypto.randomBytes(9).toString('base64url');
    users.create(email, 'Administrador', password, 'admin');
    logger.warn('==============================================================');
    logger.warn(`Usuario administrador creado: ${email}`);
    if (!env.ADMIN_PASSWORD) logger.warn(`Contraseña temporal: ${password}  (cámbiala al entrar)`);
    logger.warn('==============================================================');
  }

  // 3) Canales y servidor HTTP.
  channels.init();
  const app = createApp();
  const server = app.listen(env.PORT, env.HOST, () => {
    logger.info(`Panel de administración: ${env.PUBLIC_URL ?? `http://localhost:${env.PORT}`}/admin`);
  });

  // 4) Mantenimiento periódico.
  const maintenance = setInterval(() => {
    cleanupSessions();
    events.prune(90);
  }, 6 * 3600_000);
  maintenance.unref();

  const shutdown = async (signal: string) => {
    logger.info({ signal }, 'Cerrando…');
    server.close();
    await channels.shutdown();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('unhandledRejection', (err) => logger.error({ err }, 'Promesa rechazada sin manejar'));
}

bootstrap().catch((err: unknown) => {
  logger.fatal({ err }, 'Error fatal al iniciar');
  process.exit(1);
});
