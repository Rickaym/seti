/** OpenAI-compatible endpoints the user added; each key lives in its own connection. */
export const MODEL_ENDPOINTS = `
CREATE TABLE model_endpoint (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  base_url TEXT NOT NULL,
  model TEXT NOT NULL,
  context_k INTEGER NOT NULL,
  images BOOLEAN NOT NULL DEFAULT false,
  connection_id TEXT NOT NULL REFERENCES connection(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL
);
`
