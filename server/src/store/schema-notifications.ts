/** Push subscriptions, one per device; which kinds notify; and agents muted for notifications. */
export const NOTIFICATIONS = `
CREATE TABLE push_device (
  device_id TEXT PRIMARY KEY,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  label TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE notification_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  finished BOOLEAN NOT NULL,
  needs_you BOOLEAN NOT NULL,
  updated_at TEXT NOT NULL
);

ALTER TABLE task ADD COLUMN notifications_muted BOOLEAN NOT NULL DEFAULT false;
`

/** The workspace each browser shows and whether its notifications keep to it, by its device id. */
export const NOTIFY_SCOPE = `
CREATE TABLE notify_scope (
  device_id TEXT PRIMARY KEY,
  workspace_id TEXT REFERENCES workspace(id) ON DELETE SET NULL,
  workspace_only BOOLEAN NOT NULL DEFAULT true,
  updated_at TEXT NOT NULL
);
`

/** What each device's push service last answered, and when a Seti page there was last open. */
export const PUSH_DELIVERY = `
ALTER TABLE push_device ADD COLUMN delivered_at TEXT;
ALTER TABLE push_device ADD COLUMN failed_at TEXT;
ALTER TABLE push_device ADD COLUMN failing_since TEXT;
ALTER TABLE push_device ADD COLUMN last_error TEXT;
ALTER TABLE push_device ADD COLUMN seen_at TEXT;
`
