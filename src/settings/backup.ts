import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { catalog, type ProductInput } from '../catalog/repository.js';
import { parseCatalogFile } from '../catalog/importer.js';
import { autoAssignImages, isAllowedImage, storeProductImage } from '../catalog/images.js';
import { transaction, run } from '../db/database.js';
import { knowledge } from '../knowledge/repository.js';
import { childLogger } from '../logger.js';
import { SECRET_PATHS, SECRET_PLACEHOLDER, settingsSchemas, type SettingsKey } from './schema.js';
import { settings } from './store.js';

const log = childLogger('backup');
const KEYS = Object.keys(settingsSchemas) as SettingsKey[];

/** Exporta la configuración (sin claves secretas), el catálogo y la base de conocimiento. */
export function exportBackup(): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of KEYS) {
    const value = structuredClone(settings.forAdmin(key).value) as Record<string, unknown>;
    for (const p of SECRET_PATHS[key]) {
      const parts = p.split('.');
      let cur: Record<string, unknown> | undefined = value;
      for (const part of parts.slice(0, -1)) cur = cur?.[part] as Record<string, unknown> | undefined;
      if (cur) cur[parts[parts.length - 1]!] = '';
    }
    out[key] = value;
  }
  return {
    format: 'chatbot-ia-backup',
    version: 1,
    exportedAt: new Date().toISOString(),
    settings: out,
    products: catalog.all().map(({ id: _id, created_at: _c, updated_at: _u, ...p }) => p),
    knowledge: knowledge.list().map(({ title, content, active }) => ({ title, content, active })),
  };
}

const backupSchema = z.object({
  settings: z.record(z.string(), z.unknown()).optional(),
  products: z.array(z.record(z.string(), z.unknown())).optional(),
  knowledge: z.array(z.object({ title: z.string(), content: z.string(), active: z.boolean().optional() })).optional(),
});

/** Importa un respaldo. Las claves secretas actuales se conservan. */
export function importBackup(data: unknown, opts: { replaceCatalog?: boolean; replaceKnowledge?: boolean } = {}): { settings: string[]; products: number; knowledge: number } {
  const parsed = backupSchema.parse(data);
  const applied: string[] = [];
  for (const key of KEYS) {
    const incoming = parsed.settings?.[key];
    if (!incoming || typeof incoming !== 'object') continue;
    const value = structuredClone(incoming) as Record<string, unknown>;
    // Secretos vacíos en el respaldo = conservar los actuales.
    for (const p of SECRET_PATHS[key]) {
      const parts = p.split('.');
      let cur: Record<string, unknown> | undefined = value;
      for (const part of parts.slice(0, -1)) cur = cur?.[part] as Record<string, unknown> | undefined;
      const last = parts[parts.length - 1]!;
      if (cur && !cur[last]) cur[last] = SECRET_PLACEHOLDER;
    }
    settings.set(key, { ...(settings.forAdmin(key).value as object), ...value });
    applied.push(key);
  }
  let products = 0;
  if (parsed.products) {
    const r = catalog.bulkInsert(parsed.products as ProductInput[], opts.replaceCatalog === false ? 'upsert' : 'replace');
    products = r.inserted + r.updated;
  }
  let kb = 0;
  if (parsed.knowledge) {
    transaction(() => {
      if (opts.replaceKnowledge !== false) run('DELETE FROM knowledge');
      for (const k of parsed.knowledge!) {
        knowledge.create({ title: k.title, content: k.content, active: k.active ?? true });
        kb++;
      }
    });
  }
  return { settings: applied, products, knowledge: kb };
}

/**
 * Carga una carpeta semilla en el primer arranque (o con "Restaurar plantilla").
 * Estructura: config.json, catalog.csv|xlsx, knowledge.json, images/
 */
export async function loadSeedDir(dir: string): Promise<void> {
  if (!fs.existsSync(dir)) {
    log.warn({ dir }, 'Carpeta semilla no encontrada');
    return;
  }
  const configFile = path.join(dir, 'config.json');
  const knowledgeFile = path.join(dir, 'knowledge.json');
  const catalogFile = ['catalog.xlsx', 'catalog.csv', 'catalog.json'].map((f) => path.join(dir, f)).find((f) => fs.existsSync(f));

  importBackup({
    settings: fs.existsSync(configFile) ? (JSON.parse(fs.readFileSync(configFile, 'utf8')) as Record<string, unknown>) : undefined,
    knowledge: fs.existsSync(knowledgeFile) ? (JSON.parse(fs.readFileSync(knowledgeFile, 'utf8')) as unknown[]) : undefined,
  } as unknown);

  if (catalogFile) {
    const { items } = await parseCatalogFile(fs.readFileSync(catalogFile), catalogFile);
    const r = catalog.bulkInsert(items, 'replace');
    log.info({ inserted: r.inserted, errors: r.errors.length }, 'Catálogo semilla cargado');
  }

  const imagesDir = path.join(dir, 'images');
  if (fs.existsSync(imagesDir)) {
    const files = fs
      .readdirSync(imagesDir)
      .filter(isAllowedImage)
      .map((f) => ({ originalName: f, stored: storeProductImage(fs.readFileSync(path.join(imagesDir, f)), f) }));
    const matched = autoAssignImages(files).filter((r) => r.productId).length;
    log.info({ files: files.length, matched }, 'Imágenes semilla asignadas');
  }
}
