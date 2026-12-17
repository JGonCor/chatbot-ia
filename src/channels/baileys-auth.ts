import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync, type StatementSync } from 'node:sqlite';
import { useSqliteAuthState } from 'baileys';

/**
 * Sesión de WhatsApp (Baileys) guardada en SQLite con el `node:sqlite` de Node.
 *
 * Baileys trae `useSqliteAuthState`, pensado para `better-sqlite3` (un módulo nativo
 * que hay que compilar). Aquí se le pasa una base `node:sqlite` envuelta con la misma
 * forma, así no hace falta instalar compiladores en el servidor.
 */

type Row = Record<string, unknown>;

/** Envoltorio mínimo con la forma de `better-sqlite3` que usa `useSqliteAuthState`. */
class BetterSqliteShim {
  private inTx = false;
  constructor(private readonly db: DatabaseSync) {}

  pragma(sql: string): void {
    this.db.exec(`PRAGMA ${sql}`);
  }

  exec(sql: string): void {
    this.db.exec(sql);
  }

  prepare(sql: string): { get: (...p: unknown[]) => Row | undefined; run: (...p: unknown[]) => unknown; iterate: (...p: unknown[]) => IterableIterator<Row> } {
    const stmt: StatementSync = this.db.prepare(sql);
    return {
      get: (...p) => stmt.get(...(p as never[])) as Row | undefined,
      run: (...p) => stmt.run(...(p as never[])),
      iterate: (...p) => stmt.iterate(...(p as never[])) as IterableIterator<Row>,
    };
  }

  /** Igual que `db.transaction(fn)` de better-sqlite3, con la variante `.immediate`. */
  transaction<A extends unknown[]>(fn: (...args: A) => void): ((...args: A) => void) & { immediate: (...args: A) => void } {
    const runIn = (mode: string, args: A) => {
      if (this.inTx) return fn(...args); // transacción anidada: ya estamos dentro de una
      this.db.exec(`BEGIN ${mode}`);
      this.inTx = true;
      try {
        fn(...args);
        this.db.exec('COMMIT');
      } catch (err) {
        this.db.exec('ROLLBACK');
        throw err;
      } finally {
        this.inTx = false;
      }
    };
    const wrapped = ((...args: A) => runIn('DEFERRED', args)) as ((...args: A) => void) & { immediate: (...args: A) => void };
    wrapped.immediate = (...args: A) => runIn('IMMEDIATE', args);
    return wrapped;
  }

  close(): void {
    this.db.close();
  }
}

export type BaileysAuth = Awaited<ReturnType<typeof useSqliteAuthState>>;

/** Abre (o crea) la sesión guardada. Usa ':memory:' en pruebas. */
export async function openBaileysAuth(dbPath: string): Promise<BaileysAuth> {
  if (dbPath !== ':memory:') fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA busy_timeout = 5000;');
  const shim = new BetterSqliteShim(db);
  try {
    return await useSqliteAuthState({ dbPath, database: shim as unknown as NonNullable<Parameters<typeof useSqliteAuthState>[0]['database']> });
  } catch (err) {
    shim.close();
    throw err;
  }
}
