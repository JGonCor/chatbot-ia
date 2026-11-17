import path from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { dataDir, env } from '../env.js';
import { migrations } from './migrations.js';

const file = env.NODE_ENV === 'test' ? ':memory:' : path.join(dataDir, 'chatbot.db');

export const db = new DatabaseSync(file);
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');

type Params = SQLInputValue[];

export function all<T>(sql: string, ...params: Params): T[] {
  return db.prepare(sql).all(...params) as T[];
}

export function get<T>(sql: string, ...params: Params): T | undefined {
  return db.prepare(sql).get(...params) as T | undefined;
}

export function run(sql: string, ...params: Params): { changes: number; lastId: number } {
  const r = db.prepare(sql).run(...params);
  return { changes: Number(r.changes), lastId: Number(r.lastInsertRowid) };
}

export function transaction<T>(fn: () => T): T {
  db.exec('BEGIN');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export const now = () => new Date().toISOString();

/** Aplica las migraciones pendientes en orden. */
export function migrate(): void {
  db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)');
  const applied = new Set(all<{ version: number }>('SELECT version FROM schema_migrations').map((r) => r.version));
  for (const m of migrations) {
    if (applied.has(m.version)) continue;
    transaction(() => {
      db.exec(m.sql);
      run('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)', m.version, now());
    });
  }
}

migrate();
