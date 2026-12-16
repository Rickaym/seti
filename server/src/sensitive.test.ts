import { describe, expect, it } from 'vitest'
import { sensitiveKinds, withoutSensitive } from './sensitive.js'

describe('sensitiveKinds', () => {
  it.each([
    ['call the vendor on +44 20 7946 0958 for outages', 'phone number'],
    ['vendor support +1 (555) 010-0199', 'phone number'],
    ['office line (020) 7946 0958', 'phone number'],
    ['mobile 07700 900461', 'phone number'],
    ['desk 0532 123 45 67', 'phone number'],
    ['front desk 555-010-0199', 'phone number'],
    ['tel: 5550199', 'phone number'],
    ['whatsapp +491701234567', 'phone number'],
    ['write to jo.doe@example.com about it', 'email address'],
    ['owner: ops+alerts@example.org.', 'email address'],
    // eslint-disable-next-line sonarjs/no-hardcoded-passwords -- an invented value the filter must catch
    ['password=hunter2rocks', 'secret'],
    ['api_key: "a1b2c3d4e5f6"', 'secret'],
    ['Authorization: Bearer abcdefghijklmnop1234', 'secret'],
    [`deploy with ghp_${'x1'.repeat(18)}`, 'secret'],
    ['keys live in ~/.aws/credentials', 'credential path'],
    ['use /home/dev/.ssh/id_ed25519 to push', 'credential path'],
    ['the deploy key is ~/.ssh/deploy_key', 'credential path'],
    ['settings read app/.env.production', 'credential path'],
    ['copy .env first', 'credential path'],
    ['the token is in ~/.config/gh-token', 'credential path'],
    ['auth uses /srv/keys/service-account-prod.json', 'credential path'],
    ['sign with android/app/upload.keystore', 'credential path'],
    ['store in creds/release.jks', 'credential path'],
    ['Seti reads ~/.seti/credentials/db-password', 'credential path'],
    ['dev runs use ~/.seti/dev-credentials/api', 'credential path'],
    ['the agent keeps it in secrets/token.txt', 'credential path'],
    ['check ~/.netrc', 'credential path'],
    ['the old id_rsa key', 'credential path'],
  ])('finds %s', (line, kind) => {
    expect(sensitiveKinds(line)).toContain(kind)
  })

  it.each([
    'Released v1.12.3 and 10.20.30 on 2026-12-15',
    'meeting 15.12.2026 and 12/15/2026, 05-12-2026 10:00',
    'serves on localhost:8080 and 127.0.0.1:5432',
    'fixed in commit 1234567 and a1b2c3d4e5f6',
    'see issue #12345, PLT-1234 and PR 4567',
    'docs list 10.0.0.1 and 192.168.100.200 as examples',
    'diff +12345 -6789 lines',
    'build 2026121510 took 1,234,567 ms',
    'the token budget is 200000 tokens',
    'ask the user for credentials, never store a password',
    'token: stored in the vault',
    'code in server/src/tokens.ts and src/credentials/store.ts',
    'e2e/tests/token-refresh.spec.ts covers it',
    'read docs/security.md and package.json',
    'copy .env.example to start',
    'push to git@github.com:example/repo.git',
    'install @scope/credential-helpers',
    'open https://example.com/api/token for the docs',
    'uuid 123e4567-e89b-12d3-a456-426614174000',
    'call 3 times, then call the vendor',
  ])('leaves %s alone', (line) => {
    expect(sensitiveKinds(line)).toEqual([])
  })
})

describe('withoutSensitive', () => {
  it('names what it took out and keeps the rest of the note', () => {
    expect(withoutSensitive('- Call the vendor on +44 20 7946 0958 for outages [user 2026-12-01]')).toBe(
      '- Call the vendor on the phone number for outages [user 2026-12-01]',
    )
    expect(withoutSensitive('- Push with the deploy key at ~/.ssh/deploy_key on release days')).toBe(
      '- Push with the deploy key at the credential file on release days',
    )
  })

  it('drops a line that means nothing without its value', () => {
    expect(withoutSensitive('- Jo: +44 20 7946 0958 [user 2026-12-01]')).toBeNull()
    expect(withoutSensitive('- jo.doe@example.com')).toBeNull()
  })

  it('returns a line with nothing sensitive as it was', () => {
    const line = '- Releases go out on Tuesdays from v1.12.3 [seen 2026-12-01]'
    expect(withoutSensitive(line)).toBe(line)
  })
})
