/** Each backup run's outcome, and the folder backups go to when the user picked one. */
export const BACKUP_RUNS = `
CREATE TABLE backup_run (
  id BIGSERIAL PRIMARY KEY,
  at TEXT NOT NULL,
  ok BOOLEAN NOT NULL,
  folder TEXT NOT NULL,
  file TEXT,
  bytes BIGINT,
  reason TEXT
);
CREATE INDEX backup_run_ok_at ON backup_run(ok, at);
CREATE TABLE backup_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  folder TEXT,
  updated_at TEXT NOT NULL
);
`
