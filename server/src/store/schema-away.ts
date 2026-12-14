/**
 * Away: whether the user is away, since and until when, and the words agents read; and each
 * request Away answered or shelved, by agent and by the Away it happened in, for the summary on
 * return. A request asked again in the same Away counts on its first row.
 */
export const AWAY = `
CREATE TABLE away_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  since TEXT,
  until TEXT,
  message TEXT,
  ended_at TEXT,
  last_since TEXT,
  updated_at TEXT NOT NULL
);
CREATE TABLE away_item (
  id BIGSERIAL PRIMARY KEY,
  away_since TEXT NOT NULL,
  task_id TEXT NOT NULL REFERENCES task(id) ON DELETE CASCADE,
  outcome TEXT NOT NULL CHECK (outcome IN ('denied', 'answered', 'shelved')),
  ask_key TEXT NOT NULL,
  what TEXT NOT NULL,
  repeats INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  told_at TEXT,
  UNIQUE (away_since, task_id, ask_key)
);
CREATE INDEX away_item_since ON away_item (away_since, task_id);
ALTER TABLE question DROP CONSTRAINT question_answered_by_check;
ALTER TABLE question ADD CONSTRAINT question_answered_by_check CHECK (answered_by IN ('user', 'ea', 'away'));
`

/**
 * Each request Seti answered for the user, by Away or a timeout, until the user acknowledges it.
 * The same ask answered again for the same reason counts on its open row.
 */
export const REQUEST_ACKS = `
CREATE TABLE request_ack (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES task(id) ON DELETE CASCADE,
  reason TEXT NOT NULL CHECK (reason IN ('away', 'timed_out')),
  outcome TEXT NOT NULL CHECK (outcome IN ('denied', 'answered', 'shelved', 'expired')),
  ask_key TEXT NOT NULL,
  what TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 1,
  first_at TEXT NOT NULL,
  last_at TEXT NOT NULL,
  acked_at TEXT
);
CREATE UNIQUE INDEX request_ack_open ON request_ack (task_id, ask_key, reason, outcome) WHERE acked_at IS NULL;
CREATE INDEX request_ack_waiting ON request_ack (last_at) WHERE acked_at IS NULL;
`

/** Away's mode, Hold or Flow, and the calls Flow allowed once in the user's place. */
export const AWAY_MODES = `
ALTER TABLE away_settings ADD COLUMN mode TEXT NOT NULL DEFAULT 'hold' CHECK (mode IN ('hold', 'flow'));
ALTER TABLE away_item DROP CONSTRAINT away_item_outcome_check;
ALTER TABLE away_item ADD CONSTRAINT away_item_outcome_check
  CHECK (outcome IN ('denied', 'answered', 'shelved', 'allowed'));
ALTER TABLE request_ack DROP CONSTRAINT request_ack_outcome_check;
ALTER TABLE request_ack ADD CONSTRAINT request_ack_outcome_check
  CHECK (outcome IN ('denied', 'answered', 'shelved', 'expired', 'allowed'));
`

/** How long the last Away was set to last, so the sidebar's one-click Away starts the same. */
export const AWAY_LAST_HOURS = `
ALTER TABLE away_settings ADD COLUMN last_hours INTEGER CHECK (last_hours IN (1, 2, 4, 8, 24));
`
