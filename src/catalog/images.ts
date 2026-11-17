import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { env, uploadsDir } from '../env.js';
import { normalize } from '../lib/text.js';
import { catalog, type Product } from './repository.js';

export const productImagesDir = path.join(uploadsDir, 'products');
export const chatMediaDir = path.join(uploadsDir, 'chat');
fs.mkdirSync(productImagesDir, { recursive: true });
fs.mkdirSync(chatMediaDir, { recursive: true });

export const IMAGE_MIME: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
};

export function isAllowedImage(filename: string): boolean {
  return path.extname(filename).toLowerCase() in IMAGE_MIME;
}

/** Guarda una imagen subida con un nombre seguro y devuelve el nombre almacenado. */
export function storeProductImage(buffer: Buffer, originalName: string): string {
  const ext = path.extname(originalName).toLowerCase();
  if (!(ext in IMAGE_MIME)) throw new Error('Formato de imagen no permitido (usa jpg, png, webp o gif).');
  const base = normalize(path.basename(originalName, ext)).replace(/[^a-z0-9]+/g, '-').slice(0, 40) || 'imagen';
  const stored = `${base}-${randomUUID().slice(0, 8)}${ext}`;
  fs.writeFileSync(path.join(productImagesDir, stored), buffer);
  return stored;
}

/** Ruta pública relativa de la imagen de un producto (o URL externa). */
export function productImagePath(p: Pick<Product, 'image'>): string | null {
  if (!p.image) return null;
  if (/^https?:\/\//i.test(p.image)) return p.image;
  return `/media/products/${encodeURIComponent(p.image)}`;
}

/** URL absoluta (requiere PUBLIC_URL para imágenes locales). */
export function productImageAbsoluteUrl(p: Pick<Product, 'image'>): string | null {
  const rel = productImagePath(p);
  if (!rel || /^https?:\/\//i.test(rel)) return rel;
  return env.PUBLIC_URL ? `${env.PUBLIC_URL.replace(/\/$/, '')}${rel}` : null;
}

/** Ruta en disco de una imagen local de producto, si existe. */
export function productImageFile(p: Pick<Product, 'image'>): string | null {
  if (!p.image || /^https?:\/\//i.test(p.image)) return null;
  const file = path.join(productImagesDir, path.basename(p.image));
  return fs.existsSync(file) ? file : null;
}

/** Tokens para comparar nombres: separa números de letras ("6+128GB" → 6, 128, gb). */
function matchTokens(text: string): Set<string> {
  const ignore = new Set(['de', 'la', 'el', 'con', 'y', 'img', 'imagen', 'foto', 'png', 'jpg', 'nuevo', 'gb', 'g']);
  return new Set(
    normalize(text)
      .replace(/(\d)([a-z])/g, '$1 $2')
      .replace(/([a-z])(\d)/g, '$1 $2')
      .split(/[^a-z0-9]+/)
      .filter((t) => t && !ignore.has(t)),
  );
}

/** Igualdad tolerante a errores de tipeo en palabras largas ("challeger" ≈ "challenger"). */
function similarWord(a: string, b: string): boolean {
  if (a === b) return true;
  if (a.length < 5 || b.length < 5 || Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  let j = 0;
  let edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i++;
      j++;
      continue;
    }
    if (++edits > 1) return false;
    if (a.length > b.length) i++;
    else if (b.length > a.length) j++;
    else {
      i++;
      j++;
    }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}

/**
 * Qué tanto se parece un nombre de archivo a un producto (0 a 1).
 * Es conservador: una foto equivocada es peor que ninguna, así que exige que coincidan
 * las palabras (marca, tipo) y, si el archivo tiene números (tamaño, capacidad), al menos uno.
 */
export function imageMatchScore(fileBase: string, productText: string): number {
  const f = [...matchTokens(fileBase)];
  const p = [...matchTokens(productText)];
  // Submarcas habituales: "Redmi" es Xiaomi, "Moto" es Motorola, etc.
  const ALIASES: Record<string, string[]> = { xiaomi: ['redmi', 'poco', 'mi'], motorola: ['moto'], apple: ['iphone'], honor: ['magic'] };
  for (const [brand, alias] of Object.entries(ALIASES)) if (p.includes(brand)) p.push(...alias);
  if (f.length === 0 || p.length === 0) return 0;
  const has = (t: string) => p.some((x) => similarWord(t, x));
  const inter = f.filter(has).length;
  const words = f.filter((t) => !/^\d+$/.test(t));
  const numbers = f.filter((t) => /^\d+$/.test(t));
  if (words.length === 0 || words.filter(has).length === 0) return 0;
  const productHasNumbers = p.some((t) => /^\d+$/.test(t));
  if (numbers.length > 0 && productHasNumbers && !numbers.some(has)) return 0;
  const containment = inter / f.length;
  const jaccard = inter / (f.length + p.length - inter);
  const score = 0.65 * containment + 0.35 * jaccard;
  // Se tolera una palabra faltante solo si al menos otras dos coinciden y el resto encaja bien.
  const matchedWords = words.filter(has).length;
  const missingWords = words.length - matchedWords;
  if (missingWords > 1 || (missingWords === 1 && (matchedWords < 2 || score < 0.55))) return 0;
  return score;
}

export interface ImageMatchResult {
  file: string;
  productId: number | null;
  productName: string | null;
  score: number;
}

/**
 * Asigna imágenes a productos comparando el nombre del archivo con el producto.
 * Primero busca coincidencia exacta con la columna "imagen" del catálogo; luego por similitud.
 */
export function autoAssignImages(files: { originalName: string; stored: string }[], opts: { overwrite?: boolean; minScore?: number } = {}): ImageMatchResult[] {
  const products = catalog.all();
  const minScore = opts.minScore ?? 0.5;
  const taken = new Set<number>();
  const results: ImageMatchResult[] = [];

  for (const f of files) {
    const baseName = path.basename(f.originalName, path.extname(f.originalName));
    let best: { p: Product; score: number } | null = null;

    // 1) Coincidencia exacta con la columna imagen (p. ej. "tv-samsung-50.png").
    const exact = products.find((p) => p.image && normalize(path.basename(p.image)) === normalize(f.originalName));
    if (exact) best = { p: exact, score: 1 };

    // 2) Similitud por palabras.
    if (!best) {
      for (const p of products) {
        if (taken.has(p.id)) continue;
        if (!opts.overwrite && p.image && productImageFile(p)) continue;
        const score = imageMatchScore(baseName, `${p.brand ?? ''} ${p.name} ${p.category}`);
        if (score >= minScore && (!best || score > best.score)) best = { p, score };
      }
    }

    if (best) {
      taken.add(best.p.id);
      catalog.setImage(best.p.id, f.stored);
      results.push({ file: f.originalName, productId: best.p.id, productName: best.p.name, score: Number(best.score.toFixed(2)) });
    } else {
      results.push({ file: f.originalName, productId: null, productName: null, score: 0 });
    }
  }
  return results;
}
