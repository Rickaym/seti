import type { MarkChoice, MarkFields, MessagingTools } from '@seti/shared'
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

/** A server the user treats as a messaging service, pinned to the entry it was marked for. */
export interface MarkRow {
  name: string
  fingerprint: string
  service: MarkChoice
  /** The tools the user sorted; null for the Slack client, whose tools Seti knows. */
  tools: MessagingTools | null
  fields: MarkFields
}

/**
 * The user's marks of MCP servers, one per server of their own config. A Slack client mark is
 * also kept in the old `mcp_slack_client` table, in the same transaction, so a release rolled
 * back to reads exactly the Slack client marks the user has now; a mark for a mod's service lives
 * in `mcp_mod_mark`, which such a release does not read.
 */
export const mcpMarks = {
  all: async (): Promise<MarkRow[]> =>
    sql<MarkRow[]>`SELECT name, fingerprint, service, tools, fields FROM mcp_mark
      UNION ALL SELECT name, fingerprint, service, NULL, '{}'::jsonb FROM mcp_mod_mark ORDER BY name`,
  set: async (row: MarkRow): Promise<void> => {
    const tools = row.tools === null ? null : sql.json({ ...row.tools })
    const fields = sql.json({ ...row.fields })
    await sql.begin(async (tx) => {
      await tx`DELETE FROM mcp_slack_client WHERE name = ${row.name}`
      await tx`DELETE FROM mcp_mark WHERE name = ${row.name}`
      await tx`DELETE FROM mcp_mod_mark WHERE name = ${row.name}`
      if (row.service.startsWith('mod:')) {
        await tx`INSERT INTO mcp_mod_mark (name, fingerprint, service, marked_at)
          VALUES (${row.name}, ${row.fingerprint}, ${row.service}, ${now()})`
        return
      }
      await tx`INSERT INTO mcp_mark (name, fingerprint, service, tools, fields, marked_at)
        VALUES (${row.name}, ${row.fingerprint}, ${row.service}, ${tools}, ${fields}, ${now()})`
      if (row.service === 'slack-client') {
        await tx`INSERT INTO mcp_slack_client (name, fingerprint, marked_at)
          VALUES (${row.name}, ${row.fingerprint}, ${now()})`
      }
    })
  },
  remove: async (name: string): Promise<boolean> =>
    sql.begin(async (tx) => {
      await tx`DELETE FROM mcp_slack_client WHERE name = ${name}`
      const mod = (await tx`DELETE FROM mcp_mod_mark WHERE name = ${name}`).count
      return (await tx`DELETE FROM mcp_mark WHERE name = ${name}`).count + mod > 0
    }),
}
