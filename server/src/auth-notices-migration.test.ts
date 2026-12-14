import { describe, expect, it } from 'vitest'
import { migrateWith } from './test-migration.js'

const AT = '2026-12-01T10:00:00.000Z'
const LATER = '2027-01-01T10:00:00.000Z'
const MAC =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15'

const SEED = `
INSERT INTO passkey (id, credential_id, public_key, counter, transports, rp_id, name, synced, created_at)
  VALUES ('pk1', 'cred1', 'key', 0, '[]', 'seti.example.com', 'Desk', true, '${AT}');
INSERT INTO auth_session (id, token_hash, passkey_id, host, user_agent, ip, created_at, last_seen_at, expires_at)
  VALUES ('s1', 'hash1', 'pk1', 'seti.example.com', '${MAC} build/42', NULL, '${AT}', '${AT}', '${LATER}'),
    ('s2', 'hash2', NULL, 'seti.example.com', 'curl/8', NULL, '${AT}', '${AT}', '${LATER}');
INSERT INTO audit_event (at, actor, kind, subject_type, summary, detail)
  VALUES ('${AT}', 'user', 'task.created', 'task', 'Started',
    '{"via":"public","access_identity":"Me@Example.com"}'),
    ('${AT}', 'user', 'task.created', 'task', 'Started', '{"via":"local"}');
`

describe('auth_notices migration', () => {
  it('keeps only coarse device names and counts earlier sign-ins and Access identities as seen', async () => {
    const outcome = await migrateWith('auth_notices', SEED, async (tx) => ({
      sessions: await tx`SELECT id, user_agent, device, local_key FROM auth_session ORDER BY id`,
      seen: (await tx<{ key: string }[]>`SELECT key FROM auth_seen ORDER BY key`).map((row) => row.key),
    }))
    expect(outcome.sessions).toEqual([
      { id: 's1', user_agent: '', device: 'Safari on Mac', local_key: null },
      { id: 's2', user_agent: '', device: 'Browser', local_key: null },
    ])
    expect(outcome.seen).toEqual(['access:me@example.com', 'passkey:pk1:Safari on Mac'])
  })
})
