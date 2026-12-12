/** Free space read on a slow timer, a week of it per disk, and when each level last notified. */
export const DISK_WATCH = `
CREATE TABLE disk_samples (
  disk TEXT NOT NULL,
  at TEXT NOT NULL,
  free_bytes BIGINT NOT NULL,
  total_bytes BIGINT NOT NULL,
  PRIMARY KEY (disk, at)
);
CREATE TABLE disk_alerts (
  level TEXT PRIMARY KEY,
  notified_at TEXT NOT NULL
);
`

/**
 * Seti's disk floor: since when a disk is under it, kept so a restart neither notifies again nor
 * forgets; and each agent waiting for space, with the messages Seti holds for it, in order.
 */
export const DISK_FLOOR = `
CREATE TABLE disk_floor (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  under_since TEXT
);
INSERT INTO disk_floor (id, under_since) VALUES (1, NULL);
CREATE TABLE disk_wait (
  task_id TEXT PRIMARY KEY REFERENCES task(id) ON DELETE CASCADE,
  since TEXT NOT NULL,
  held TEXT NOT NULL DEFAULT '[]',
  free_bytes BIGINT NOT NULL,
  floor_bytes BIGINT NOT NULL,
  continued_at TEXT
);
`

/**
 * A wait for room says what it waits for, disk space or memory, and whether the user started the
 * turn, since user-started turns start first when memory returns.
 */
export const ROOM_WAIT_RESOURCE = `
ALTER TABLE disk_wait ADD COLUMN resource TEXT NOT NULL DEFAULT 'disk';
ALTER TABLE disk_wait ADD COLUMN user_turn BOOLEAN NOT NULL DEFAULT false;
`
