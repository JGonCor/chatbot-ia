export const migrations: { version: number; sql: string }[] = [
  {
    version: 1,
    sql: `
      CREATE TABLE users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        email TEXT NOT NULL UNIQUE COLLATE NOCASE,
        name TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'agent' CHECK (role IN ('admin', 'agent')),
        created_at TEXT NOT NULL,
        last_login_at TEXT
      );

      CREATE TABLE sessions (
        id TEXT PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        expires_at TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE products (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        sku TEXT,
        name TEXT NOT NULL,
        category TEXT NOT NULL DEFAULT 'General',
        brand TEXT,
        price REAL,
        currency TEXT,
        description TEXT,
        tags TEXT,
        image TEXT,
        url TEXT,
        available INTEGER NOT NULL DEFAULT 1,
        active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX idx_products_category ON products(category);

      CREATE TABLE knowledge (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        title TEXT NOT NULL,
        content TEXT NOT NULL,
        active INTEGER NOT NULL DEFAULT 1,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE conversations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        channel TEXT NOT NULL,
        external_id TEXT NOT NULL,
        name TEXT,
        phone TEXT,
        status TEXT NOT NULL DEFAULT 'bot' CHECK (status IN ('bot', 'human', 'closed')),
        paused_until TEXT,
        assigned_advisor TEXT,
        unread INTEGER NOT NULL DEFAULT 0,
        last_message_at TEXT,
        last_message_preview TEXT,
        created_at TEXT NOT NULL,
        UNIQUE (channel, external_id)
      );
      CREATE INDEX idx_conversations_last ON conversations(last_message_at DESC);

      CREATE TABLE messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
        direction TEXT NOT NULL CHECK (direction IN ('in', 'out')),
        author TEXT NOT NULL CHECK (author IN ('user', 'bot', 'agent', 'system')),
        type TEXT NOT NULL DEFAULT 'text',
        text TEXT,
        media_url TEXT,
        external_id TEXT,
        meta TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX idx_messages_conversation ON messages(conversation_id, id);
      CREATE INDEX idx_messages_external ON messages(external_id);

      CREATE TABLE leads (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        conversation_id INTEGER REFERENCES conversations(id) ON DELETE SET NULL,
        name TEXT,
        phone TEXT,
        email TEXT,
        interest TEXT,
        notes TEXT,
        status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'contacted', 'won', 'lost')),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        type TEXT NOT NULL,
        conversation_id INTEGER,
        detail TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX idx_events_type ON events(type, id DESC);

      CREATE TABLE ai_usage (
        day TEXT NOT NULL,
        provider TEXT NOT NULL,
        model TEXT NOT NULL,
        requests INTEGER NOT NULL DEFAULT 0,
        input_tokens INTEGER NOT NULL DEFAULT 0,
        output_tokens INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (day, provider, model)
      );
    `,
  },
  {
    // WhatsApp por dispositivo vinculado pasó de whatsapp-web.js (…@c.us) a Baileys (…@s.whatsapp.net):
    // se renombran los chats para que el historial de cada cliente siga en la misma conversación.
    version: 2,
    sql: `
      UPDATE conversations SET external_id = substr(external_id, 1, length(external_id) - 5) || '@s.whatsapp.net'
      WHERE channel = 'whatsapp' AND external_id LIKE '%@c.us'
        AND NOT EXISTS (
          SELECT 1 FROM conversations c2 WHERE c2.channel = 'whatsapp'
            AND c2.external_id = substr(conversations.external_id, 1, length(conversations.external_id) - 5) || '@s.whatsapp.net'
        );
    `,
  },
];
