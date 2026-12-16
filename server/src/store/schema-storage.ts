/** The automatic clean of idle agents' rebuildable folders: off until the user turns it on. */
export const STORAGE_SETTINGS = `
CREATE TABLE storage_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  auto_clean BOOLEAN NOT NULL DEFAULT false,
  idle_days INTEGER NOT NULL DEFAULT 14,
  last_run_at TEXT,
  last_freed_bytes BIGINT,
  updated_at TEXT NOT NULL
);
`

/** Folders in the work root an agent's processes made or worked in while new, by birth time. */
export const WORK_FOLDER_CLAIMS = `
CREATE TABLE work_folder_claim (
  dir TEXT NOT NULL,
  task_id TEXT NOT NULL REFERENCES task(id) ON DELETE CASCADE,
  born_ms BIGINT NOT NULL,
  seen_at TEXT NOT NULL,
  PRIMARY KEY (dir, task_id)
);
CREATE INDEX work_folder_claim_task ON work_folder_claim(task_id);
`

/**
 * Storage's nightly clean takes over the clone and root sweeps from Dreaming: how far each
 * night's run may go and whether it ended; the dream-side columns and the tidy switch go.
 */
export const STORAGE_NIGHTLY_CLEAN = `
CREATE TABLE storage_sweep_night (
  night TEXT PRIMARY KEY,
  run_until TEXT NOT NULL,
  ended_at TEXT,
  cut BOOLEAN NOT NULL DEFAULT false
);
ALTER TABLE dream_night DROP COLUMN clones_until, DROP COLUMN clones_ended_at, DROP COLUMN clones_cut;
ALTER TABLE dream_settings DROP COLUMN cleanups;
`
