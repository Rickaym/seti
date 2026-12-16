/**
 * The friction ledger: per agent, UTC day and signature, counts, cost and the transcript records
 * that show it, never text; where each agent's build has reached; and the night it was built.
 */
export const FRICTION_LEDGER = `
CREATE TABLE friction_day (
  task_id TEXT NOT NULL REFERENCES task(id) ON DELETE CASCADE,
  day TEXT NOT NULL,
  sig TEXT NOT NULL,
  kind TEXT NOT NULL,
  tool TEXT,
  fields JSONB NOT NULL DEFAULT '{}',
  count INTEGER NOT NULL,
  calls INTEGER NOT NULL DEFAULT 0,
  seconds INTEGER NOT NULL DEFAULT 0,
  first_at TEXT NOT NULL,
  last_at TEXT NOT NULL,
  refs JSONB NOT NULL DEFAULT '[]',
  PRIMARY KEY (task_id, day, sig)
);
CREATE INDEX friction_day_day ON friction_day(day);
CREATE TABLE friction_scan (
  task_id TEXT PRIMARY KEY REFERENCES task(id) ON DELETE CASCADE,
  from_day TEXT NOT NULL,
  last_id BIGINT NOT NULL,
  built_at TEXT NOT NULL
);
ALTER TABLE dream_night ADD COLUMN friction_at TEXT;
`
