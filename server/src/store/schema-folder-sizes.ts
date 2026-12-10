/** Each measured folder's size, kept so a restart shows it at once and walks it only when old. */
export const FOLDER_SIZES = `
CREATE TABLE folder_sizes (
  dir TEXT PRIMARY KEY,
  bytes BIGINT NOT NULL,
  files BIGINT NOT NULL,
  capped BOOLEAN NOT NULL,
  measured_at TEXT,
  at_ms BIGINT NOT NULL,
  ttl_ms BIGINT NOT NULL
);
`

/** Each agent root's last walk: its size, its rebuildable part and its largest folders. */
export const ROOT_SIZES = `
CREATE TABLE root_sizes (
  root TEXT PRIMARY KEY,
  bytes BIGINT NOT NULL,
  files BIGINT NOT NULL,
  capped BOOLEAN NOT NULL,
  measured_at TEXT,
  rebuildable_bytes BIGINT NOT NULL,
  biggest JSONB NOT NULL,
  at_ms BIGINT NOT NULL,
  ttl_ms BIGINT NOT NULL
);
`
