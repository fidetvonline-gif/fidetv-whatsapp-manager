-- FideTV WhatsApp Manager D1 schema (binding name: DB)
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS contacts (
  phone TEXT PRIMARY KEY, saved_name TEXT DEFAULT '', display_name TEXT DEFAULT '',
  real_name TEXT DEFAULT '', status TEXT DEFAULT 'pending', opted_in INTEGER DEFAULT 0,
  group_name TEXT DEFAULT '', tags TEXT DEFAULT '[]', added_at INTEGER, last_action TEXT DEFAULT '',
  last_inbound_at INTEGER DEFAULT 0, updated_at INTEGER DEFAULT 0);
CREATE INDEX IF NOT EXISTS idx_contacts_status ON contacts(status);
CREATE INDEX IF NOT EXISTS idx_contacts_group ON contacts(group_name);
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT, wa_id TEXT UNIQUE, phone TEXT NOT NULL,
  direction TEXT NOT NULL, body TEXT DEFAULT '', status TEXT DEFAULT '',
  action TEXT DEFAULT '', created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_messages_phone ON messages(phone, created_at);
CREATE TABLE IF NOT EXISTS campaigns (
  id TEXT PRIMARY KEY, name TEXT, message TEXT, audience TEXT DEFAULT 'opted-in',
  group_name TEXT DEFAULT '', when_at TEXT DEFAULT '', sent TEXT DEFAULT '[]', created_at INTEGER);
CREATE TABLE IF NOT EXISTS rules (id INTEGER PRIMARY KEY AUTOINCREMENT, keys TEXT, reply TEXT);
CREATE TABLE IF NOT EXISTS templates (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, text TEXT);
CREATE TABLE IF NOT EXISTS workflows (
  id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, trigger_text TEXT,
  cond TEXT DEFAULT 'always', action TEXT DEFAULT 'reply', value TEXT DEFAULT '');
CREATE TABLE IF NOT EXISTS activity (id INTEGER PRIMARY KEY AUTOINCREMENT, type TEXT, at INTEGER);
CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, expires_at INTEGER NOT NULL);
