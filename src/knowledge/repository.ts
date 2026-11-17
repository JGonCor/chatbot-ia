import { z } from 'zod';
import { all, get, run, now } from '../db/database.js';
import { scoreMatch } from '../lib/text.js';

export interface KnowledgeEntry {
  id: number;
  title: string;
  content: string;
  active: boolean;
  updated_at: string;
}

type Row = Omit<KnowledgeEntry, 'active'> & { active: number };
const toEntry = (r: Row): KnowledgeEntry => ({ ...r, active: !!r.active });

export const knowledgeInputSchema = z.object({
  title: z.string().trim().min(1, 'El título es obligatorio').max(200),
  content: z.string().trim().min(1, 'El contenido es obligatorio').max(20000),
  active: z.boolean().default(true),
});

/** Base de conocimiento: preguntas frecuentes, políticas, guías, etc. */
export const knowledge = {
  list(): KnowledgeEntry[] {
    return all<Row>('SELECT * FROM knowledge ORDER BY title').map(toEntry);
  },
  get(id: number): KnowledgeEntry | undefined {
    const r = get<Row>('SELECT * FROM knowledge WHERE id = ?', id);
    return r ? toEntry(r) : undefined;
  },
  create(input: unknown): KnowledgeEntry {
    const k = knowledgeInputSchema.parse(input);
    const { lastId } = run('INSERT INTO knowledge (title, content, active, updated_at) VALUES (?, ?, ?, ?)', k.title, k.content, k.active ? 1 : 0, now());
    return this.get(lastId)!;
  },
  update(id: number, input: unknown): KnowledgeEntry | undefined {
    const k = knowledgeInputSchema.parse(input);
    run('UPDATE knowledge SET title = ?, content = ?, active = ?, updated_at = ? WHERE id = ?', k.title, k.content, k.active ? 1 : 0, now(), id);
    return this.get(id);
  },
  remove(id: number): boolean {
    return run('DELETE FROM knowledge WHERE id = ?', id).changes > 0;
  },
  /** Tamaño total del contenido activo (para decidir si va completo en el prompt). */
  totalChars(): number {
    return get<{ n: number | null }>('SELECT SUM(LENGTH(title) + LENGTH(content)) n FROM knowledge WHERE active = 1')?.n ?? 0;
  },
  active(): KnowledgeEntry[] {
    return all<Row>('SELECT * FROM knowledge WHERE active = 1 ORDER BY title').map(toEntry);
  },
  search(query: string, limit = 4): KnowledgeEntry[] {
    return this.active()
      .map((e) => ({ e, score: scoreMatch(query, [{ text: e.title, weight: 3 }, { text: e.content, weight: 1 }]) }))
      .filter((r) => r.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit)
      .map((r) => r.e);
  },
};
