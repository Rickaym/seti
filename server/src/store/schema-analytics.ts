/** Usage analytics: the user's switch with the install's random ids, and the recorded events. */
export const ANALYTICS = `
CREATE TABLE analytics_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  recording BOOLEAN NOT NULL DEFAULT false,
  install_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE analytics_event (
  id BIGSERIAL PRIMARY KEY,
  at TEXT NOT NULL,
  record JSONB NOT NULL
);
CREATE INDEX analytics_event_at ON analytics_event(at);
`
