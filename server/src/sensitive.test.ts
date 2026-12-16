import { describe, expect, it } from 'vitest'
import { sensitiveKinds, sensitiveSpans, withoutSensitive } from './sensitive.js'

/** An invented value of the shape a token has. */
const SAMPLE = 'a1b2c3d4e5f6a7b8c9d0'
/** Invented webhook URLs, put together so no scanner reads them as real ones. */
const SLACK_HOOK = ['https://hooks.slack.com/services', 'T0000', 'B0000', SAMPLE].join('/')
const DISCORD_HOOK = ['https://discord.com/api/webhooks', '1234567890', SAMPLE].join('/')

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
    ['api_key: "a1b2c3d4e5f6"', 'secret'], // gitleaks:allow
    ['Authorization: Bearer abcdefghijklmnop1234', 'secret'],
    [`deploy with ghp_${'x1'.repeat(18)}`, 'secret'],
    ['keys live in ~/.aws/credentials', 'credential path'],
    ['use /home/dev/.ssh/id_ed25519 to push', 'credential path'],
    ['the deploy key is ~/.ssh/deploy_key', 'credential path'],
    ['settings read app/.env.production', 'credential path'],
    ['copy app/.env first', 'credential path'],
    ['desk 0 532 123 45 67', 'phone number'],
    ['desk 0 (532) 123 45 67', 'phone number'],
    ['write to mailto:jo@example.com', 'email address'],
    ['Claude Code signs in with ~/.claude/.credentials.json', 'credential path'],
    ['gh keeps its login in ~/.config/gh/hosts.yml', 'credential path'],
    [`- GITHUB_TOKEN=${SAMPLE}`, 'secret'],
    [`- DB_PASSWORD=${SAMPLE}`, 'secret'],
    [`- AWS_SECRET_ACCESS_KEY=${SAMPLE}/K7MDENG/bPxRfiCY`, 'secret'],
    [`- \`GITHUB_TOKEN=${SAMPLE}\``, 'secret'],
    [`- github_token: ${SAMPLE}`, 'secret'],
    [`- secret_key = ${SAMPLE}`, 'secret'],
    [`- AccountKey=${SAMPLE}==`, 'secret'],
    ['the token is in ~/.config/gh-token', 'credential path'],
    ['auth uses /srv/keys/service-account-prod.json', 'credential path'],
    ['sign with android/app/upload.keystore', 'credential path'],
    ['store in creds/release.jks', 'credential path'],
    ['Seti reads ~/.seti/credentials/db-password', 'credential path'],
    ['dev runs use ~/.seti/dev-credentials/api', 'credential path'],
    ['the agent keeps it in secrets/token.txt', 'credential path'],
    ['check ~/.netrc', 'credential path'],
    ['front desk 555.010.0199', 'phone number'],
    ['phone 555 010 0199', 'phone number'],
    ['mobile: 555 010 0199', 'phone number'],
    ['Jo: 07700900461', 'phone number'],
    ['message them on wa.me/905321234567', 'phone number'],
    ['write to jo@example.com: weekly', 'email address'],
    [`alerts post to ${SLACK_HOOK}`, 'secret'],
    [`alerts post to ${DISCORD_HOOK}`, 'secret'],
    ['the password is hunter2rocks', 'secret'],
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
    'set modes 0644 0600 0755',
    'the API call took 1234567 ms',
    'mobile app build 2026121510 shipped',
    'call graph has 1234567 nodes',
    'call PLT-1234567 first',
    'ssh deploy@ci.example.com and scp -P 22 root@k8s.internal',
    'Co-Authored-By: Claude <noreply@anthropic.com>',
    'commits as bot@users.noreply.github.com',
    'never commit .env files and add .env to .gitignore',
    'the model loads tokenizer.json and theme/tokens.json',
    'POST /oauth/token and GET /v1/secrets',
    'nginx serves /etc/ssl/certs/fullchain.pem',
    'hosts live in ~/.ssh/config',
    'run bin/token-refresh nightly',
    'ticket 202-612-1600 is closed',
    'batch sizes 128 256 1024',
    'timings 120 450 1200 ms',
    'retry after 100 200 400 800 1600 ms',
    'ports 8080 8443 9090 3000',
    'ids 101 202 3003 and 404 505 6006',
    'dimensions 1920 1080 and 640 480 1280 720',
    'offsets 0 128 256 1024',
    'sizes 0 100 200 300 400',
    'the password is required for every login',
  ])('leaves %s alone', (line) => {
    expect(sensitiveKinds(line)).toEqual([])
  })
})

describe('sensitiveSpans', () => {
  it('names one value by one key however it is written', () => {
    const keys = (line: string) => sensitiveSpans(line).map((one) => one.key)
    expect(keys('call +44 20 7946 0958')).toEqual(keys('phone: +44-20-7946-0958'))
    expect(keys('Jo.Doe@Example.com')).toEqual(keys('write to jo.doe@example.com'))
  })
})

describe('withoutSensitive', () => {
  it('takes out only the values it is told to', () => {
    const line = '- Ask jo.doe@example.com or call +44 20 7946 0958'
    const phone = (one: { kind: string }) => one.kind === 'phone number'
    expect(withoutSensitive(line, phone)).toBe('- Ask jo.doe@example.com or call the phone number')
  })

  it('names the secret of an env line in a bullet', () => {
    expect(withoutSensitive(`- GITHUB_TOKEN=${SAMPLE} for the release job`)).toBe(
      '- GITHUB_TOKEN=the secret for the release job',
    )
  })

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
