/**
 * Network hosts: hosts the user defines once, which agents reach over TCP or UDP when their
 * access turns them on. Defaults, agents' choices and credential sets use the access tables with
 * kind 'nethost' and the alias as the item.
 */
export const NETWORK_HOSTS = `
CREATE TABLE network_host (
  alias TEXT PRIMARY KEY,
  address TEXT NOT NULL,
  kind TEXT NOT NULL,
  rules JSONB NOT NULL,
  private BOOLEAN NOT NULL DEFAULT false,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX network_host_alias_lower ON network_host (lower(alias));
`
