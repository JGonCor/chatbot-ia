import type { NextFunction, Request, Response } from 'express';
import { all, get, run, now } from '../db/database.js';
import { hashPassword, randomToken, sha256, verifyPassword } from '../lib/crypto.js';
import { isProd } from '../env.js';

export interface User {
  id: number;
  email: string;
  name: string;
  role: 'admin' | 'agent';
  created_at: string;
  last_login_at: string | null;
}

declare module 'express-serve-static-core' {
  interface Request {
    user?: User;
    rawBody?: Buffer;
  }
}

const COOKIE = 'cb_sid';
const SESSION_DAYS = 7;

export const users = {
  count(): number {
    return get<{ n: number }>('SELECT COUNT(*) n FROM users')?.n ?? 0;
  },
  list(): User[] {
    return all<User>('SELECT id, email, name, role, created_at, last_login_at FROM users ORDER BY id');
  },
  byId(id: number): User | undefined {
    return get<User>('SELECT id, email, name, role, created_at, last_login_at FROM users WHERE id = ?', id);
  },
  create(email: string, name: string, password: string, role: User['role']): User {
    if (password.length < 8) throw new Error('La contraseña debe tener al menos 8 caracteres.');
    const { lastId } = run('INSERT INTO users (email, name, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?)', email.trim(), name.trim(), hashPassword(password), role, now());
    return this.byId(lastId)!;
  },
  setPassword(id: number, password: string): void {
    if (password.length < 8) throw new Error('La contraseña debe tener al menos 8 caracteres.');
    run('UPDATE users SET password_hash = ? WHERE id = ?', hashPassword(password), id);
    run('DELETE FROM sessions WHERE user_id = ?', id);
  },
  remove(id: number): boolean {
    return run('DELETE FROM users WHERE id = ?', id).changes > 0;
  },
  verify(email: string, password: string): User | null {
    const row = get<User & { password_hash: string }>('SELECT * FROM users WHERE email = ?', email.trim());
    if (!row || !verifyPassword(password, row.password_hash)) return null;
    run('UPDATE users SET last_login_at = ? WHERE id = ?', now(), row.id);
    return this.byId(row.id)!;
  },
};

function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (header ?? '').split(';')) {
    const eq = part.indexOf('=');
    if (eq > 0) out[part.slice(0, eq).trim()] = decodeURIComponent(part.slice(eq + 1).trim());
  }
  return out;
}

export function createSession(res: Response, userId: number): void {
  const token = randomToken(32);
  const expires = new Date(Date.now() + SESSION_DAYS * 86400_000);
  run('INSERT INTO sessions (id, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)', sha256(token), userId, expires.toISOString(), now());
  res.cookie(COOKIE, token, { httpOnly: true, sameSite: 'lax', secure: isProd, expires, path: '/' });
}

export function destroySession(req: Request, res: Response): void {
  const token = parseCookies(req.headers.cookie)[COOKIE];
  if (token) run('DELETE FROM sessions WHERE id = ?', sha256(token));
  res.clearCookie(COOKIE, { path: '/' });
}

export function cleanupSessions(): void {
  run('DELETE FROM sessions WHERE expires_at < ?', now());
}

/** Carga el usuario de la sesión (si existe). */
export function loadUser(req: Request, _res: Response, next: NextFunction): void {
  const token = parseCookies(req.headers.cookie)[COOKIE];
  if (token) {
    const row = get<{ user_id: number; expires_at: string }>('SELECT user_id, expires_at FROM sessions WHERE id = ?', sha256(token));
    if (row && row.expires_at > now()) req.user = users.byId(row.user_id);
  }
  next();
}

/** Exige sesión iniciada y, en peticiones que modifican datos, la cabecera anti-CSRF. */
export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  if (!req.user) {
    res.status(401).json({ error: 'Debes iniciar sesión.' });
    return;
  }
  if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.get('x-requested-with') !== 'chatbot-admin') {
    res.status(403).json({ error: 'Petición no permitida.' });
    return;
  }
  next();
}

export function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  if (req.user?.role !== 'admin') {
    res.status(403).json({ error: 'Solo los administradores pueden hacer esto.' });
    return;
  }
  next();
}
