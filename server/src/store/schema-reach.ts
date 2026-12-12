/**
 * The requests each agent's egress proxy let through, per UTC day, host, port and route: counts
 * only, with no path, query, header or body.
 */
export const EGRESS_DAYS = `
CREATE TABLE egress_day (
  task_id TEXT NOT NULL,
  day TEXT NOT NULL,
  host TEXT NOT NULL,
  port INTEGER NOT NULL,
  via TEXT NOT NULL,
  requests BIGINT NOT NULL DEFAULT 0,
  writes BIGINT NOT NULL DEFAULT 0,
  PRIMARY KEY (task_id, day, host, port, via)
);
CREATE INDEX egress_day_day ON egress_day(day);
CREATE INDEX egress_day_via ON egress_day(via, day);
`
