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

/**
 * One follow per agent and thread: each send records its thread, and follows that name one
 * thread two ways (a Gmail id in another case, a Slack thread by one of its replies) merge into
 * the live, most recently active one, which keeps the newest cursors, every reply and the count.
 */
export const FOLLOW_ONCE = `
ALTER TABLE thread_send ADD COLUMN thread TEXT;
CREATE INDEX thread_reply_message ON thread_reply (message);

CREATE TEMP TABLE follow_key AS
SELECT f.id, f.task_id, f.service,
  CASE WHEN f.service = 'gmail' THEN lower(f.container) ELSE f.container END AS container,
  CASE WHEN f.service = 'gmail' THEN lower(f.thread) ELSE COALESCE((SELECT p.thread FROM thread_reply r
    JOIN thread_follow p ON p.id = r.follow_id
    WHERE p.service = f.service AND p.container = f.container AND r.message = f.thread
      AND p.thread <> p.container AND f.thread <> f.container
    ORDER BY p.id LIMIT 1), f.thread) END AS thread
FROM thread_follow f;

CREATE TEMP TABLE follow_merge AS
SELECT k.id, first_value(k.id) OVER (PARTITION BY k.task_id, k.service, k.container, k.thread
    ORDER BY (f.stopped_at IS NULL) DESC, f.last_activity_at DESC, f.id DESC) AS keeper
FROM follow_key k JOIN thread_follow f ON f.id = k.id;

UPDATE thread_follow f SET
  since = g.since, last_sent_at = g.last_sent_at, last_activity_at = g.last_activity_at,
  replies = g.replies, read_at = g.read_at, open_until = g.open_until,
  url = COALESCE(f.url, g.url), space = CASE WHEN f.space = '' THEN g.space ELSE f.space END,
  lifetime = CASE WHEN f.stopped_at IS NULL AND g.kept THEN 'kept' ELSE f.lifetime END,
  every = f.every OR (f.stopped_at IS NULL AND g.every),
  addressees = (SELECT COALESCE(array_agg(DISTINCT a), '{}') FROM follow_merge m
    JOIN thread_follow o ON o.id = m.id, unnest(o.addressees) AS a WHERE m.keeper = f.id)
FROM (SELECT m.keeper, max(o.since) AS since, max(o.last_sent_at) AS last_sent_at,
    max(o.last_activity_at) AS last_activity_at, sum(o.replies)::int AS replies, max(o.read_at) AS read_at,
    max(o.open_until) AS open_until, max(o.url) AS url, max(o.space) AS space,
    bool_or(o.lifetime = 'kept' AND o.stopped_at IS NULL) AS kept,
    bool_or(o.every AND o.stopped_at IS NULL) AS every
  FROM follow_merge m JOIN thread_follow o ON o.id = m.id
  GROUP BY m.keeper HAVING count(*) > 1) g
WHERE f.id = g.keeper;

UPDATE thread_reply r SET follow_id = m.keeper FROM follow_merge m
WHERE r.follow_id = m.id AND m.id <> m.keeper
  AND NOT EXISTS (SELECT 1 FROM thread_reply k WHERE k.follow_id = m.keeper AND k.message = r.message)
  AND r.id = (SELECT min(o.id) FROM thread_reply o JOIN follow_merge n ON n.id = o.follow_id
    WHERE n.keeper = m.keeper AND n.id <> n.keeper AND o.message = r.message);

DELETE FROM thread_follow f USING follow_merge m WHERE f.id = m.id AND m.id <> m.keeper;

UPDATE thread_follow f SET container = k.container, thread = k.thread FROM follow_key k
WHERE f.id = k.id AND (f.container <> k.container OR f.thread <> k.thread);

DROP TABLE follow_merge;
DROP TABLE follow_key;
`
