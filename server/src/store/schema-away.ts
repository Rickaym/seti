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
