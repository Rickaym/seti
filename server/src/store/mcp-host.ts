import { now, sql } from '../db.js'

/** A server the user runs on the host, pinned to the config entry it was turned on for. */
export interface HostServerRow {
  name: string
  fingerprint: string
}

/** The MCP servers the user runs on the host rather than in each agent's sandbox. */
export const mcpHostServers = {
  all: async (): Promise<HostServerRow[]> =>
    sql<HostServerRow[]>`SELECT name, fingerprint FROM mcp_host_server ORDER BY name`,
  set: async (name: string, fingerprint: string): Promise<void> => {
    await sql`INSERT INTO mcp_host_server (name, fingerprint, enabled_at) VALUES (${name}, ${fingerprint}, ${now()})
      ON CONFLICT (name) DO UPDATE SET fingerprint = excluded.fingerprint, enabled_at = excluded.enabled_at`
  },
  remove: async (name: string): Promise<boolean> =>
    (await sql`DELETE FROM mcp_host_server WHERE name = ${name}`).count > 0,
}

/** The stdio servers the user marked as their Slack, each pinned to the entry it was marked for. */
export const mcpSlackClients = {
  all: async (): Promise<HostServerRow[]> =>
    sql<HostServerRow[]>`SELECT name, fingerprint FROM mcp_slack_client ORDER BY name`,
  set: async (name: string, fingerprint: string): Promise<void> => {
    await sql`INSERT INTO mcp_slack_client (name, fingerprint, marked_at) VALUES (${name}, ${fingerprint}, ${now()})
      ON CONFLICT (name) DO UPDATE SET fingerprint = excluded.fingerprint, marked_at = excluded.marked_at`
  },
  remove: async (name: string): Promise<boolean> =>
    (await sql`DELETE FROM mcp_slack_client WHERE name = ${name}`).count > 0,
}
