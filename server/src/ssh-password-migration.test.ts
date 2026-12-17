import { describe, expect, it } from 'vitest'
import { migrateWith } from './test-migration.js'

const SEED = `
  INSERT INTO ssh_key (id, name, type, public_key, fingerprint, source, created_at, updated_at)
    VALUES ('key-a', 'ops', 'ssh-ed25519', 'ssh-ed25519 AAAA ops', 'SHA256:a', 'generated', 'x', 'x');
  INSERT INTO ssh_host (alias, hostname, port, username, key_id, jump, options, created_at, updated_at) VALUES
    ('box', '203.0.113.9', 22, 'ops', 'key-a', NULL, '[]', 'x', 'x'),
    ('bare', '203.0.113.10', 22, 'ops', NULL, NULL, '[]', 'x', 'x');`

describe('the ssh host password migration', () => {
  it('keeps every host a key host and lets a host hold a password or a key, never both', async () => {
    const result = await migrateWith('ssh_host_password', SEED, async (tx) => {
      const hosts = await tx<{ alias: string; key_id: string | null; password_id: string | null }[]>`
        SELECT alias, key_id, password_id FROM ssh_host ORDER BY alias`
      await tx`UPDATE ssh_host SET password_id = 'pw-1' WHERE alias = 'bare'`
      const both = await tx`SAVEPOINT both_logins`.then(async () =>
        tx`UPDATE ssh_host SET password_id = 'pw-2' WHERE alias = 'box'`.then(
          () => 'saved',
          async (e: unknown) => {
            await tx`ROLLBACK TO SAVEPOINT both_logins`
            return e instanceof Error ? e.message : String(e)
          },
        ),
      )
      return { hosts, both }
    })
    expect(result.hosts).toEqual([
      { alias: 'bare', key_id: null, password_id: null },
      { alias: 'box', key_id: 'key-a', password_id: null },
    ])
    expect(result.both).toContain('ssh_host_one_login')
  })
})
