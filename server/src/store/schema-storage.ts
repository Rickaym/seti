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
 * Storage's nightly clean takes over the clone and root sweeps from Dreaming. Its switch starts
 * as Dreaming with its Tidy was, so an install sweeps tonight exactly when it swept last night,
 * and agents and workspaces switched out of Dreaming stay out of it. A slim's time keeps the
 * wait before removal from shortening when the night's name moves to Seti's zone. The
 * Dreaming-side columns go; an earlier build needs the dump taken before the upgrade.
 */
export const STORAGE_NIGHTLY_CLEAN = `
ALTER TABLE storage_settings ADD COLUMN nightly BOOLEAN NOT NULL DEFAULT false;
INSERT INTO storage_settings (id, nightly, updated_at)
  SELECT 1, true, to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
  FROM dream_settings WHERE id = 1 AND enabled AND cleanups
  ON CONFLICT (id) DO UPDATE SET nightly = true;
CREATE TABLE storage_clean_off (
  task_id TEXT UNIQUE REFERENCES task(id) ON DELETE CASCADE,
  workspace_id TEXT UNIQUE REFERENCES workspace(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  CHECK ((task_id IS NULL) <> (workspace_id IS NULL))
);
INSERT INTO storage_clean_off (task_id, workspace_id, created_at)
  SELECT task_id, workspace_id, created_at FROM dream_opt_out;
CREATE TABLE storage_sweep_night (
  night TEXT PRIMARY KEY,
  run_until TEXT NOT NULL,
  ended_at TEXT,
  cut BOOLEAN NOT NULL DEFAULT false
);
ALTER TABLE clone_sweep ADD COLUMN slimmed_at TEXT;
ALTER TABLE dream_night DROP COLUMN clones_until, DROP COLUMN clones_ended_at, DROP COLUMN clones_cut;
ALTER TABLE dream_settings DROP COLUMN cleanups;
`
