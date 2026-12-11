/**
 * The tool usage roll-up: names and counts per day, agent and model, never inputs or results. The
 * agent's name is kept so a deleted agent still reads; there is no foreign key for that reason.
 * `tool_usage_open` maps a started call to its row until it ends, so an error counts against it.
 * `tool_usage_backfill` holds the cut between counting live and counting what was stored before:
 * rows of `task_message` (archived ones too) and `audit_event` up to the cut ids are the
 * backfill's, later ones live.
 */
export const TOOL_USAGE = `
CREATE TABLE tool_usage (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  day TEXT NOT NULL,
  workspace_id TEXT NOT NULL,
  task_id TEXT NOT NULL,
  agent TEXT NOT NULL,
  runtime TEXT NOT NULL,
  model TEXT NOT NULL,
  kind TEXT NOT NULL,
  name TEXT NOT NULL,
  calls INTEGER NOT NULL DEFAULT 0,
  errors INTEGER NOT NULL DEFAULT 0,
  asks INTEGER NOT NULL DEFAULT 0,
  asks_denied INTEGER NOT NULL DEFAULT 0,
  refused INTEGER NOT NULL DEFAULT 0,
  UNIQUE (day, workspace_id, task_id, runtime, model, kind, name)
);

CREATE TABLE tool_usage_hour (
  day TEXT NOT NULL,
  workspace_id TEXT NOT NULL,
  task_id TEXT NOT NULL,
  hour SMALLINT NOT NULL,
  calls INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, workspace_id, task_id, hour)
);

CREATE TABLE tool_usage_open (
  task_id TEXT NOT NULL,
  call_id TEXT NOT NULL,
  usage_id BIGINT NOT NULL,
  started_at TEXT NOT NULL,
  PRIMARY KEY (task_id, call_id)
);

CREATE TABLE tool_usage_backfill (
  cut BIGINT NOT NULL,
  audit_cut BIGINT NOT NULL,
  after_task TEXT NOT NULL DEFAULT '',
  audit_after BIGINT NOT NULL DEFAULT 0
);
INSERT INTO tool_usage_backfill (cut, audit_cut)
  SELECT GREATEST((SELECT COALESCE(MAX(id), 0) FROM task_message),
      (SELECT COALESCE(MAX((chunk ->> 'last_id')::bigint), 0) FROM task_archive,
        jsonb_array_elements(chunks::jsonb) AS chunk)),
    (SELECT COALESCE(MAX(id), 0) FROM audit_event);
`

/**
 * The last plan limits read for each account, by its opaque key, so a Claude login no longer in
 * use still shows what it had and when. Windows only: labels, percentages and reset times.
 */
export const ACCOUNT_READINGS = `
CREATE TABLE account_reading (
  key TEXT PRIMARY KEY,
  windows JSONB NOT NULL,
  source TEXT NOT NULL,
  read_at TEXT NOT NULL
);
`
