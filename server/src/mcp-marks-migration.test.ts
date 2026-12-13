import { describe, expect, it } from 'vitest'
import { migrateWith } from './test-migration.js'

const AT = '2026-11-01T00:00:00.000Z'
const PIN = 'a'.repeat(64)

const SEED = `
INSERT INTO mcp_slack_client (name, fingerprint, marked_at) VALUES ('slack-user', '${PIN}', '${AT}');
`

interface Row {
  name: string
  fingerprint: string
  service: string
  tools: unknown
  fields: unknown
  marked_at: string
}

describe('mcp_marks migration', () => {
  it('carries each Slack switch mark over as the Slack client, pinned the same, and keeps the old table', async () => {
    const { rows, old } = await migrateWith('mcp_marks', SEED, async (tx) => ({
      rows: await tx<Row[]>`SELECT name, fingerprint, service, tools, fields, marked_at FROM mcp_mark`,
      old: await tx<{ name: string }[]>`SELECT name FROM mcp_slack_client`,
    }))
    expect(rows).toEqual([
      { name: 'slack-user', fingerprint: PIN, service: 'slack-client', tools: null, fields: {}, marked_at: AT },
    ])
    expect(old).toEqual([{ name: 'slack-user' }])
  })

  it('refuses a mark of a kind of service without its sorted tools, and the Slack client with them', async () => {
    const refused = async (values: string) =>
      migrateWith('mcp_marks', '', async (tx) => {
        try {
          await tx.unsafe(
            `SAVEPOINT s; INSERT INTO mcp_mark (name, fingerprint, service, tools, marked_at) VALUES ${values}`,
          )
          return false
        } catch {
          await tx.unsafe('ROLLBACK TO SAVEPOINT s')
          return true
        }
      })
    expect(await refused(`('chat', '${PIN}', 'mail', NULL, '${AT}')`)).toBe(true)
    expect(await refused(`('chat', '${PIN}', 'slack-client', '{}', '${AT}')`)).toBe(true)
    expect(await refused(`('chat', '${PIN}', 'sms', '{}', '${AT}')`)).toBe(true)
    expect(await refused(`('chat', '${PIN}', 'mail', '{}', '${AT}')`)).toBe(false)
  })
})
