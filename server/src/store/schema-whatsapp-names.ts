/**
 * WhatsApp chats Seti saw named in the bridge's deliveries or the WhatsApp server's own listings,
 * so a send can name its chat: the name, the one before a change, and whether a message passed.
 */
export const WHATSAPP_NAMES = `
CREATE TABLE whatsapp_name (
  jid TEXT PRIMARY KEY,
  is_group BOOLEAN NOT NULL,
  name TEXT,
  name_key TEXT,
  previous_name TEXT,
  renamed_at TEXT,
  source TEXT NOT NULL,
  first_seen TEXT NOT NULL,
  last_seen TEXT NOT NULL,
  chatted_at TEXT
);
CREATE INDEX whatsapp_name_key ON whatsapp_name (name_key);
`
