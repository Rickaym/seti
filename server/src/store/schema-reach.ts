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

/**
 * Samples of the sockets of agents on Host network, per UTC day, protocol, peer address class and
 * port: no address beyond its class, no payload, no process.
 */
export const SOCKET_DAYS = `
CREATE TABLE socket_day (
  task_id TEXT NOT NULL,
  day TEXT NOT NULL,
  proto TEXT NOT NULL,
  class TEXT NOT NULL,
  port INTEGER NOT NULL,
  samples BIGINT NOT NULL DEFAULT 0,
  PRIMARY KEY (task_id, day, proto, class, port)
);
CREATE INDEX socket_day_day ON socket_day(day);
`
