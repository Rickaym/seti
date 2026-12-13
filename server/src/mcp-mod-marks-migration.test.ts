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
  it("keeps every mark, and takes a mod adapter's service with no tools of the user's", async () => {
    const { rows, refused } = await migrateWith('mcp_mod_marks', SEED, async (tx) => {
      const tried = async (values: string) => {
        try {
          await tx.unsafe(
            `SAVEPOINT s; INSERT INTO mcp_mark (name, fingerprint, service, tools, marked_at) VALUES ${values}`,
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
          await tried(`('relay', '${PIN}', 'mod:relay-adapter.relay', NULL, '${AT}')`),
          await tried(`('relay', '${PIN}', 'mod:relay-adapter.relay', '{}', '${AT}')`),
          await tried(`('relay', '${PIN}', 'mod:Relay.x', NULL, '${AT}')`),
          await tried(`('relay', '${PIN}', 'mod:relay', NULL, '${AT}')`),
          await tried(`('relay', '${PIN}', 'mail', NULL, '${AT}')`),
          await tried(`('relay', '${PIN}', 'slack-client', '{}', '${AT}')`),
        ],
      }
    })
    expect(rows).toEqual([
      { name: 'chat', service: 'mail' },
      { name: 'slack-user', service: 'slack-client' },
    ])
    expect(refused).toEqual([false, true, true, true, true, true])
  })
})
