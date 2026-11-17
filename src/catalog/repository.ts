import { z } from 'zod';
import { all, get, run, now, transaction } from '../db/database.js';
import { scoreMatch } from '../lib/text.js';

export interface Product {
  id: number;
  sku: string | null;
  name: string;
  category: string;
  brand: string | null;
  price: number | null;
  currency: string | null;
  description: string | null;
  tags: string | null;
  image: string | null;
  url: string | null;
  available: boolean;
  active: boolean;
  created_at: string;
  updated_at: string;
}

type ProductRow = Omit<Product, 'available' | 'active'> & { available: number; active: number };

const nullableStr = z
  .union([z.string(), z.number(), z.null()])
  .optional()
  .transform((v) => (v === undefined || v === null || String(v).trim() === '' ? null : String(v).trim()));

const boolish = z
  .union([z.boolean(), z.string(), z.number()])
  .optional()
  .transform((v) => {
    if (v === undefined || v === '') return true;
    if (typeof v === 'boolean') return v;
    return !['0', 'no', 'false', 'falso', 'agotado', 'inactivo', 'n'].includes(String(v).trim().toLowerCase());
  });

export const productInputSchema = z.object({
  sku: nullableStr,
  name: z.string().trim().min(1, 'El nombre es obligatorio'),
  category: z
    .string()
    .trim()
    .optional()
    .transform((v) => v || 'General'),
  brand: nullableStr,
  price: z
    .union([z.number(), z.string(), z.null()])
    .optional()
    .transform((v) => {
      if (v === undefined || v === null || v === '') return null;
      if (typeof v === 'number') return v;
      // Acepta formatos como "$ 1.299.000" o "1,299.00".
      const cleaned = v.replace(/[^\d.,-]/g, '');
      const normalized = /,\d{1,2}$/.test(cleaned) ? cleaned.replace(/\./g, '').replace(',', '.') : cleaned.replace(/[.,](?=\d{3}(\D|$))/g, '').replace(',', '.');
      const n = Number(normalized);
      return Number.isFinite(n) ? n : null;
    }),
  currency: nullableStr,
  description: nullableStr,
  tags: nullableStr,
  image: nullableStr,
  url: nullableStr,
  available: boolish,
  active: boolish,
});
export type ProductInput = z.input<typeof productInputSchema>;

const toProduct = (r: ProductRow): Product => ({ ...r, available: !!r.available, active: !!r.active });

export const catalog = {
  list(opts: { q?: string; category?: string; limit?: number; offset?: number } = {}): { items: Product[]; total: number } {
    const where: string[] = [];
    const params: (string | number)[] = [];
    if (opts.category) {
      where.push('category = ?');
      params.push(opts.category);
    }
    if (opts.q) {
      where.push('(name LIKE ? OR brand LIKE ? OR sku LIKE ? OR tags LIKE ?)');
      const like = `%${opts.q}%`;
      params.push(like, like, like, like);
    }
    const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const total = get<{ n: number }>(`SELECT COUNT(*) n FROM products ${clause}`, ...params)?.n ?? 0;
    const items = all<ProductRow>(
      `SELECT * FROM products ${clause} ORDER BY category, name LIMIT ? OFFSET ?`,
      ...params,
      opts.limit ?? 50,
      opts.offset ?? 0,
    ).map(toProduct);
    return { items, total };
  },

  all(): Product[] {
    return all<ProductRow>('SELECT * FROM products ORDER BY category, name').map(toProduct);
  },

  get(id: number): Product | undefined {
    const r = get<ProductRow>('SELECT * FROM products WHERE id = ?', id);
    return r ? toProduct(r) : undefined;
  },

  create(input: ProductInput): Product {
    const p = productInputSchema.parse(input);
    const ts = now();
    const { lastId } = run(
      `INSERT INTO products (sku, name, category, brand, price, currency, description, tags, image, url, available, active, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      p.sku, p.name, p.category, p.brand, p.price, p.currency, p.description, p.tags, p.image, p.url,
      p.available ? 1 : 0, p.active ? 1 : 0, ts, ts,
    );
    return this.get(lastId)!;
  },

  update(id: number, input: ProductInput): Product | undefined {
    const p = productInputSchema.parse(input);
    run(
      `UPDATE products SET sku = ?, name = ?, category = ?, brand = ?, price = ?, currency = ?, description = ?, tags = ?, image = ?, url = ?,
       available = ?, active = ?, updated_at = ? WHERE id = ?`,
      p.sku, p.name, p.category, p.brand, p.price, p.currency, p.description, p.tags, p.image, p.url,
      p.available ? 1 : 0, p.active ? 1 : 0, now(), id,
    );
    return this.get(id);
  },

  setImage(id: number, image: string | null): void {
    run('UPDATE products SET image = ?, updated_at = ? WHERE id = ?', image, now(), id);
  },

  remove(id: number): boolean {
    return run('DELETE FROM products WHERE id = ?', id).changes > 0;
  },

  removeAll(): number {
    return run('DELETE FROM products').changes;
  },

  categories(): { category: string; count: number }[] {
    return all<{ category: string; count: number }>(
      'SELECT category, COUNT(*) count FROM products WHERE active = 1 GROUP BY category ORDER BY category',
    );
  },

  count(): number {
    return get<{ n: number }>('SELECT COUNT(*) n FROM products WHERE active = 1')?.n ?? 0;
  },

  /** Búsqueda tolerante (sin tildes, plural/singular, coincidencias parciales). */
  search(query: string, opts: { limit?: number; category?: string } = {}): Product[] {
    const rows = all<ProductRow>(
      `SELECT * FROM products WHERE active = 1 ${opts.category ? 'AND category = ?' : ''}`,
      ...(opts.category ? [opts.category] : []),
    ).map(toProduct);
    return rows
      .map((p) => ({
        p,
        score: scoreMatch(query, [
          { text: p.name, weight: 3 },
          { text: p.brand, weight: 2 },
          { text: p.category, weight: 2 },
          { text: p.sku, weight: 3 },
          { text: p.tags, weight: 1.5 },
          { text: p.description, weight: 1 },
        ]),
      }))
      .filter((r) => r.score > 0)
      .sort((a, b) => b.score - a.score || Number(b.p.available) - Number(a.p.available))
      .slice(0, opts.limit ?? 6)
      .map((r) => r.p);
  },

  bulkInsert(items: ProductInput[], mode: 'append' | 'replace' | 'upsert'): { inserted: number; updated: number; errors: string[] } {
    const errors: string[] = [];
    let inserted = 0;
    let updated = 0;
    transaction(() => {
      if (mode === 'replace') run('DELETE FROM products');
      items.forEach((item, idx) => {
        const parsed = productInputSchema.safeParse(item);
        if (!parsed.success) {
          errors.push(`Fila ${idx + 2}: ${parsed.error.issues.map((i) => i.message).join(', ')}`);
          return;
        }
        if (mode === 'upsert') {
          const existing = parsed.data.sku
            ? get<{ id: number }>('SELECT id FROM products WHERE sku = ?', parsed.data.sku)
            : get<{ id: number }>('SELECT id FROM products WHERE name = ? COLLATE NOCASE', parsed.data.name);
          if (existing) {
            this.update(existing.id, item);
            updated++;
            return;
          }
        }
        this.create(item);
        inserted++;
      });
    });
    return { inserted, updated, errors };
  },
};
