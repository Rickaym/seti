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
