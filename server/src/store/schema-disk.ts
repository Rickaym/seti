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
