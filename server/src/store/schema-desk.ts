/** An agent's desk: the form people use it through and the owner's brief, one row per agent. */
export const TASK_DESKS = `
CREATE TABLE task_desk (
  task_id TEXT PRIMARY KEY REFERENCES task(id) ON DELETE CASCADE,
  definition JSONB NOT NULL,
  revision INTEGER NOT NULL,
  updated_by TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
`
