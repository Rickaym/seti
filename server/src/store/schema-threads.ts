/** Threads agents posted in elsewhere, their own messages there, and replies waiting to be routed. */
export const THREAD_FOLLOWS = `
CREATE TABLE thread_follow (
  id BIGSERIAL PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES task(id) ON DELETE CASCADE,
  service TEXT NOT NULL,
  space TEXT NOT NULL,
  container TEXT NOT NULL,
  thread TEXT NOT NULL,
  since TEXT NOT NULL,
  url TEXT,
  last_sent_at TEXT NOT NULL,
  last_activity_at TEXT NOT NULL,
  replies INTEGER NOT NULL DEFAULT 0,
  stopped_at TEXT,
  stop_reason TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (task_id, service, container, thread)
);
CREATE INDEX thread_follow_place ON thread_follow (service, container, thread) WHERE stopped_at IS NULL;
CREATE INDEX thread_follow_task ON thread_follow (task_id, last_activity_at);

CREATE TABLE thread_send (
  service TEXT NOT NULL,
  container TEXT NOT NULL,
  message TEXT NOT NULL,
  task_id TEXT NOT NULL REFERENCES task(id) ON DELETE CASCADE,
  sent_at TEXT NOT NULL,
  PRIMARY KEY (service, container, message)
);

CREATE TABLE thread_reply (
  id BIGSERIAL PRIMARY KEY,
  follow_id BIGINT NOT NULL REFERENCES thread_follow(id) ON DELETE CASCADE,
  message TEXT NOT NULL,
  author TEXT NOT NULL,
  author_name TEXT,
  bot BOOLEAN NOT NULL,
  text TEXT NOT NULL,
  url TEXT,
  bytes INTEGER NOT NULL,
  received_at TEXT NOT NULL,
  routed_at TEXT,
  outcome TEXT,
  UNIQUE (follow_id, message)
);
CREATE INDEX thread_reply_due ON thread_reply (received_at) WHERE routed_at IS NULL;
CREATE INDEX thread_reply_recent ON thread_reply (follow_id, received_at);

ALTER TABLE channel ADD COLUMN thread_replies BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE channel ADD COLUMN thread_dms BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE channel ADD COLUMN message_seen_at TEXT;
`

/** The service a webhook of a sender with no thread source of its own carries, once seen. */
export const CHANNEL_THREAD_SERVICE = `ALTER TABLE channel ADD COLUMN thread_service TEXT;`

/** Services whose followed threads Seti reads itself, such as Gmail, and when it read each. */
export const THREAD_READERS = `
CREATE TABLE thread_reader (
  service TEXT PRIMARY KEY,
  enabled BOOLEAN NOT NULL DEFAULT FALSE,
  read_at TEXT
);
ALTER TABLE thread_follow ADD COLUMN read_at TEXT;
`

/** How long each follow lasts, follows of a whole chat the user added, and each agent's default. */
export const FOLLOW_LIFETIMES = `
ALTER TABLE thread_follow ADD COLUMN lifetime TEXT NOT NULL DEFAULT 'day';
ALTER TABLE thread_follow ADD COLUMN every BOOLEAN NOT NULL DEFAULT FALSE;
CREATE INDEX thread_follow_chat ON thread_follow (service, container) WHERE stopped_at IS NULL AND every;
CREATE TABLE task_follow_lifetime (
  task_id TEXT PRIMARY KEY REFERENCES task(id) ON DELETE CASCADE,
  lifetime TEXT NOT NULL
);
`

/** People an agent's sends in a chat answered or mentioned, whose later messages there reach it. */
export const FOLLOW_ADDRESSEES = `ALTER TABLE thread_follow ADD COLUMN addressees TEXT[] NOT NULL DEFAULT '{}';`

/** Follows an agent starts by writing last a day; each follow's own lifetime is set on the follow. */
export const DROP_FOLLOW_DEFAULTS = `DROP TABLE task_follow_lifetime;`

/** When the Gmail reader last ran and why its last read failed, on the reader and each follow. */
export const MAIL_READ_ERRORS = `
ALTER TABLE thread_reader ADD COLUMN ran_at TEXT;
ALTER TABLE thread_reader ADD COLUMN error TEXT;
ALTER TABLE thread_follow ADD COLUMN read_error TEXT;
`

/** Until when any message in a chat an agent wrote in reaches it (THR-10). */
export const FOLLOW_OPEN_UNTIL = `ALTER TABLE thread_follow ADD COLUMN open_until TEXT;`
