/**
 * Where each runtime stood at Seti's last look: the version it pinned then and the failure the
 * user was told about, so a restart neither tells them again nor misses a pin that moved.
 */
export const RUNTIME_WATCH = `
CREATE TABLE runtime_watch (
  runtime TEXT PRIMARY KEY,
  pinned TEXT NOT NULL,
  failure TEXT,
  checked_at TEXT NOT NULL
);
`
