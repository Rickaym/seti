import { describe, expect, it } from 'vitest'
import { migrateWith } from './test-migration.js'

const AT = '2026-11-01T00:00:00.000Z'
const PIN = 'a'.repeat(64)

const SEED = `
INSERT INTO mcp_mark (name, fingerprint, service, tools, marked_at) VALUES
  ('slack-user', '${PIN}', 'slack-client', NULL, '${AT}'),
  ('chat', '${PIN}', 'mail', '{"send":[],"read":[],"thread":[],"manage":[]}', '${AT}');
`

describe('mcp_mod_marks migration', () => {
  it("leaves every mark as it was, and keeps a mod adapter's service in a table of its own", async () => {
    const { rows, refused } = await migrateWith('mcp_mod_marks', SEED, async (tx) => {
      const tried = async (table: string, service: string) => {
        try {
          await tx.unsafe(
            `SAVEPOINT s; INSERT INTO ${table} (name, fingerprint, service, marked_at) VALUES ('relay', '${PIN}', '${service}', '${AT}')`,
          )
          await tx.unsafe('ROLLBACK TO SAVEPOINT s')
          return false
        } catch {
          await tx.unsafe('ROLLBACK TO SAVEPOINT s')
          return true
        }
      }
      return {
        rows: await tx<{ name: string; service: string }[]>`SELECT name, service FROM mcp_mark ORDER BY name`,
        refused: [
          await tried('mcp_mod_mark', 'mod:relay-adapter.relay'),
          await tried('mcp_mod_mark', 'mod:Relay.x'),
          await tried('mcp_mod_mark', 'mod:relay'),
          await tried('mcp_mod_mark', 'slack'),
          await tried('mcp_mark', 'mod:relay-adapter.relay'),
        ],
      }
    })
    expect(rows).toEqual([
      { name: 'chat', service: 'mail' },
      { name: 'slack-user', service: 'slack-client' },
    ])
    expect(refused).toEqual([false, true, true, true, true])
  })
})
