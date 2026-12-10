/**
 * Agents of the older layout moved into a root: where and when, the session they resume, the
 * links left at their old paths, and how their first turn after the move went. A move whose undo
 * failed is kept as `stuck`, which stops every further move.
 */
export const AGENT_ROOT_MOVES = `
CREATE TABLE agent_root_move (
  task_id TEXT PRIMARY KEY REFERENCES task(id) ON DELETE CASCADE,
  state TEXT NOT NULL,
  root TEXT NOT NULL,
  at TEXT NOT NULL,
  session_id TEXT,
  links JSONB NOT NULL,
  first_turn_at TEXT,
  resumed BOOLEAN
);
`
