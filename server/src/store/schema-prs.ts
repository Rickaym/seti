/** One row holding the last PR list read from GitHub, so it shows at once after a restart. */
export const PR_LIST_CACHE = `
CREATE TABLE pr_list_cache (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  payload TEXT NOT NULL,
  fetched_at TEXT NOT NULL
);
`

/** Until when the user dismissed an agent's forgotten PR from Home and the agent list. */
export const TASK_PR_QUIET_UNTIL = `
ALTER TABLE task_pr ADD COLUMN quiet_until TEXT;
`
