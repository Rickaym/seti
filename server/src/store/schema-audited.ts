/** The Audit rule behavior, and the calls such rules let run, saved for the user to look over. */
export const AUDITED_CALLS = `
SET LOCAL lock_timeout = '15s';
ALTER TABLE permission_rule DROP CONSTRAINT permission_rule_behavior_check;
ALTER TABLE permission_rule ADD CONSTRAINT permission_rule_behavior_check
  CHECK (behavior IN ('allow', 'audit', 'ask', 'deny', 'review'));
CREATE TABLE audited_call (
  id TEXT PRIMARY KEY,
  seq BIGINT GENERATED ALWAYS AS IDENTITY,
  task_id TEXT REFERENCES task(id) ON DELETE SET NULL,
  task_title TEXT NOT NULL,
  tool_name TEXT NOT NULL,
  call_id TEXT,
  message_id BIGINT,
  input_hash TEXT NOT NULL,
  summary TEXT NOT NULL,
  plain TEXT,
  prs TEXT NOT NULL DEFAULT '[]',
  branch TEXT,
  writes TEXT NOT NULL DEFAULT '[]',
  input TEXT NOT NULL,
  rule TEXT NOT NULL,
  rule_task_id TEXT,
  state TEXT NOT NULL DEFAULT 'running' CHECK (state IN ('running', 'done', 'failed', 'stopped', 'unknown')),
  created_at TEXT NOT NULL,
  ended_at TEXT,
  seen_at TEXT
);
CREATE UNIQUE INDEX audited_call_seq ON audited_call (seq);
CREATE INDEX audited_call_unseen ON audited_call (seq) WHERE seen_at IS NULL;
CREATE INDEX audited_call_open ON audited_call (task_id, call_id) WHERE ended_at IS NULL;
CREATE UNIQUE INDEX audited_call_running ON audited_call (task_id, call_id, input_hash) WHERE state = 'running';
CREATE INDEX audited_call_task ON audited_call (task_id);
SET LOCAL lock_timeout = DEFAULT;
`
