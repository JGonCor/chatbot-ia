import { all, get, run, now } from '../db/database.js';
import { bus } from '../events.js';
import { truncate } from '../lib/text.js';

export type ChannelId = 'whatsapp' | 'web' | 'test';
export type ConversationStatus = 'bot' | 'human' | 'closed';
export type Author = 'user' | 'bot' | 'agent' | 'system';
export type MessageType = 'text' | 'image' | 'audio' | 'video' | 'document' | 'sticker' | 'location' | 'other';

export interface Conversation {
  id: number;
  channel: ChannelId;
  external_id: string;
  name: string | null;
  phone: string | null;
  status: ConversationStatus;
  paused_until: string | null;
  assigned_advisor: string | null;
  unread: number;
  last_message_at: string | null;
  last_message_preview: string | null;
  created_at: string;
}

export interface Message {
  id: number;
  conversation_id: number;
  direction: 'in' | 'out';
  author: Author;
  type: MessageType;
  text: string | null;
  media_url: string | null;
  external_id: string | null;
  meta: string | null;
  created_at: string;
}

export interface NewMessage {
  direction: 'in' | 'out';
  author: Author;
  type?: MessageType;
  text?: string | null;
  mediaUrl?: string | null;
  externalId?: string | null;
  meta?: Record<string, unknown> | null;
}

export const conversations = {
  findOrCreate(channel: ChannelId, externalId: string, info: { name?: string | null; phone?: string | null } = {}): Conversation {
    const existing = get<Conversation>('SELECT * FROM conversations WHERE channel = ? AND external_id = ?', channel, externalId);
    if (existing) {
      if ((info.name && info.name !== existing.name) || (info.phone && info.phone !== existing.phone)) {
        run('UPDATE conversations SET name = COALESCE(?, name), phone = COALESCE(?, phone) WHERE id = ?', info.name ?? null, info.phone ?? null, existing.id);
        return this.get(existing.id)!;
      }
      return existing;
    }
    const { lastId } = run(
      'INSERT INTO conversations (channel, external_id, name, phone, created_at) VALUES (?, ?, ?, ?, ?)',
      channel,
      externalId,
      info.name ?? null,
      info.phone ?? null,
      now(),
    );
    return this.get(lastId)!;
  },

  get(id: number): Conversation | undefined {
    return get<Conversation>('SELECT * FROM conversations WHERE id = ?', id);
  },

  find(channel: ChannelId, externalId: string): Conversation | undefined {
    return get<Conversation>('SELECT * FROM conversations WHERE channel = ? AND external_id = ?', channel, externalId);
  },

  list(opts: { status?: string; channel?: string; q?: string; advisors?: string[]; limit?: number; offset?: number } = {}): { items: Conversation[]; total: number } {
    const where: string[] = ["channel != 'test'"];
    const params: (string | number)[] = [];
    if (opts.advisors) {
      if (opts.advisors.length === 0) return { items: [], total: 0 };
      where.push(`assigned_advisor COLLATE NOCASE IN (${opts.advisors.map(() => '?').join(', ')})`);
      params.push(...opts.advisors);
    }
    if (opts.status) {
      where.push('status = ?');
      params.push(opts.status);
    }
    if (opts.channel) {
      where.push('channel = ?');
      params.push(opts.channel);
    }
    if (opts.q) {
      where.push('(name LIKE ? OR phone LIKE ? OR external_id LIKE ? OR last_message_preview LIKE ?)');
      const like = `%${opts.q}%`;
      params.push(like, like, like, like);
    }
    const clause = `WHERE ${where.join(' AND ')}`;
    const total = get<{ n: number }>(`SELECT COUNT(*) n FROM conversations ${clause}`, ...params)?.n ?? 0;
    const items = all<Conversation>(
      `SELECT * FROM conversations ${clause} ORDER BY COALESCE(last_message_at, created_at) DESC LIMIT ? OFFSET ?`,
      ...params,
      opts.limit ?? 50,
      opts.offset ?? 0,
    );
    return { items, total };
  },

  messages(conversationId: number, opts: { afterId?: number; limit?: number } = {}): Message[] {
    if (opts.afterId) {
      return all<Message>('SELECT * FROM messages WHERE conversation_id = ? AND id > ? ORDER BY id LIMIT ?', conversationId, opts.afterId, opts.limit ?? 200);
    }
    return all<Message>(
      'SELECT * FROM (SELECT * FROM messages WHERE conversation_id = ? ORDER BY id DESC LIMIT ?) ORDER BY id',
      conversationId,
      opts.limit ?? 200,
    );
  },

  addMessage(conversationId: number, m: NewMessage): Message {
    const ts = now();
    const { lastId } = run(
      `INSERT INTO messages (conversation_id, direction, author, type, text, media_url, external_id, meta, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      conversationId,
      m.direction,
      m.author,
      m.type ?? 'text',
      m.text ?? null,
      m.mediaUrl ?? null,
      m.externalId ?? null,
      m.meta ? JSON.stringify(m.meta) : null,
      ts,
    );
    const preview = m.text ? truncate(m.text.replace(/\s+/g, ' '), 120) : `[${m.type ?? 'mensaje'}]`;
    run(
      `UPDATE conversations SET last_message_at = ?, last_message_preview = ?, unread = unread + ? WHERE id = ?`,
      ts,
      preview,
      m.direction === 'in' ? 1 : 0,
      conversationId,
    );
    bus.emitEvent('message', { conversationId, messageId: lastId });
    return get<Message>('SELECT * FROM messages WHERE id = ?', lastId)!;
  },

  hasExternalMessage(externalId: string): boolean {
    return !!get('SELECT 1 FROM messages WHERE external_id = ?', externalId);
  },

  /** Últimos mensajes de texto para dar contexto a la IA. */
  history(conversationId: number, limit: number): Message[] {
    return all<Message>(
      `SELECT * FROM (SELECT * FROM messages WHERE conversation_id = ? AND author != 'system' ORDER BY id DESC LIMIT ?) ORDER BY id`,
      conversationId,
      limit,
    );
  },

  setStatus(id: number, status: ConversationStatus, opts: { pausedUntil?: string | null; advisor?: string | null } = {}): void {
    run(
      'UPDATE conversations SET status = ?, paused_until = ?, assigned_advisor = COALESCE(?, assigned_advisor) WHERE id = ?',
      status,
      opts.pausedUntil ?? null,
      opts.advisor ?? null,
      id,
    );
    bus.emitEvent('conversation', { conversationId: id });
  },

  markRead(id: number): void {
    run('UPDATE conversations SET unread = 0 WHERE id = ?', id);
    bus.emitEvent('conversation', { conversationId: id });
  },

  remove(id: number): boolean {
    return run('DELETE FROM conversations WHERE id = ?', id).changes > 0;
  },

  /** ¿Debe responder el bot? Reactiva automáticamente cuando vence la pausa. */
  isBotActive(conv: Conversation): boolean {
    if (conv.status === 'bot') return true;
    if (conv.status === 'human' && conv.paused_until && conv.paused_until < now()) {
      this.setStatus(conv.id, 'bot');
      return true;
    }
    return false;
  },

  /** Número de mensajes recibidos del usuario desde una fecha (para límites de uso). */
  countIncomingSince(conversationId: number, sinceIso: string): number {
    return get<{ n: number }>("SELECT COUNT(*) n FROM messages WHERE conversation_id = ? AND direction = 'in' AND created_at >= ?", conversationId, sinceIso)?.n ?? 0;
  },
};

// ---------------------------------------------------------------------------
// Leads (clientes potenciales capturados por el bot).
// ---------------------------------------------------------------------------
export interface Lead {
  id: number;
  conversation_id: number | null;
  name: string | null;
  phone: string | null;
  email: string | null;
  interest: string | null;
  notes: string | null;
  status: 'new' | 'contacted' | 'won' | 'lost';
  created_at: string;
  updated_at: string;
}

export const leads = {
  upsertForConversation(conversationId: number | null, data: Partial<Pick<Lead, 'name' | 'phone' | 'email' | 'interest' | 'notes'>>): Lead {
    const existing = conversationId ? get<Lead>('SELECT * FROM leads WHERE conversation_id = ? ORDER BY id DESC LIMIT 1', conversationId) : undefined;
    const ts = now();
    if (existing) {
      run(
        `UPDATE leads SET name = COALESCE(?, name), phone = COALESCE(?, phone), email = COALESCE(?, email),
         interest = COALESCE(?, interest), notes = CASE WHEN ? IS NULL THEN notes ELSE TRIM(COALESCE(notes, '') || char(10) || ?) END, updated_at = ? WHERE id = ?`,
        data.name ?? null,
        data.phone ?? null,
        data.email ?? null,
        data.interest ?? null,
        data.notes ?? null,
        data.notes ?? null,
        ts,
        existing.id,
      );
      return get<Lead>('SELECT * FROM leads WHERE id = ?', existing.id)!;
    }
    const { lastId } = run(
      'INSERT INTO leads (conversation_id, name, phone, email, interest, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      conversationId,
      data.name ?? null,
      data.phone ?? null,
      data.email ?? null,
      data.interest ?? null,
      data.notes ?? null,
      ts,
      ts,
    );
    return get<Lead>('SELECT * FROM leads WHERE id = ?', lastId)!;
  },
  list(status?: string): (Lead & { channel: string | null })[] {
    return all<Lead & { channel: string | null }>(
      `SELECT l.*, c.channel FROM leads l LEFT JOIN conversations c ON c.id = l.conversation_id
       ${status ? 'WHERE l.status = ?' : ''} ORDER BY l.updated_at DESC LIMIT 500`,
      ...(status ? [status] : []),
    );
  },
  setStatus(id: number, status: Lead['status']): boolean {
    return run('UPDATE leads SET status = ?, updated_at = ? WHERE id = ?', status, now(), id).changes > 0;
  },
  remove(id: number): boolean {
    return run('DELETE FROM leads WHERE id = ?', id).changes > 0;
  },
};

// ---------------------------------------------------------------------------
// Registro de eventos (guardarraíles, derivaciones, errores) para auditoría.
// ---------------------------------------------------------------------------
export type EventType = 'guardrail' | 'handoff' | 'error' | 'rate_limit' | 'channel' | 'auth';

export const events = {
  log(type: EventType, detail: Record<string, unknown> | string, conversationId: number | null = null): void {
    run(
      'INSERT INTO events (type, conversation_id, detail, created_at) VALUES (?, ?, ?, ?)',
      type,
      conversationId,
      typeof detail === 'string' ? detail : JSON.stringify(detail),
      now(),
    );
  },
  list(type?: string, limit = 200): { id: number; type: string; conversation_id: number | null; detail: string; created_at: string }[] {
    return all(`SELECT * FROM events ${type ? 'WHERE type = ?' : ''} ORDER BY id DESC LIMIT ?`, ...(type ? [type, limit] : [limit]));
  },
  prune(days = 90): void {
    run('DELETE FROM events WHERE created_at < ?', new Date(Date.now() - days * 86400_000).toISOString());
  },
};
