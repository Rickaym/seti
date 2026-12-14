import { describe, expect, it } from 'vitest'
import type { PublicAccess } from './config.js'
import { mapChecks } from './doctor-map.js'
import { publicAccessChecks } from './doctor-run.js'
import type { Check } from './doctor.js'

const AT = '2026-12-01T10:00:00.000Z'

describe('mapChecks', () => {
  it('names each first-day check that warns or fails by its own item and page', () => {
    const checks: Check[] = [
      { section: 'Claude Code', state: 'warn', label: 'no Claude login found', fix: 'claude', key: 'runtime' },
      { section: 'Agents', state: 'warn', label: 'no agent yet: start one on a repo', key: 'first-agent' },
      { section: 'Launch canary', state: 'fail', label: 'Launch check failed for start', key: 'canary' },
    ]
    expect(mapChecks(checks, AT).missing).toEqual([
      { id: 'canary', label: 'Sandbox', reason: 'Launch check failed for start', state: 'fail', place: 'sandbox' },
      { id: 'runtime', label: 'Claude', reason: 'no Claude login found', state: 'warn', place: 'runtimes' },
      {
        id: 'first-agent',
        label: 'First agent',
        reason: 'no agent yet: start one on a repo',
        state: 'warn',
        place: 'start',
      },
    ])
  })

  it('never lists an info or passing check, so off and least-privilege states stay off the card', () => {
    const checks: Check[] = [
      { section: 'Backups', state: 'info', label: 'backups off', key: 'backup' },
      { section: 'Sign-in', state: 'info', label: 'no public hostname: the local token and paired devices sign in' },
      { section: 'Notifications', state: 'ok', label: 'push reaches 1 device', key: 'push' },
      { section: 'Cache', state: 'info', label: 'Redis off (SETI_REDIS_URL=off); Seti runs without a cache' },
      { section: 'Services', state: 'warn', label: 'lingering is off: services stop when you log out' },
    ]
    expect(mapChecks(checks, AT).missing).toEqual([])
  })

  it('folds the failing host checks of a section into one line that opens the Doctor list', () => {
    const checks: Check[] = [
      { section: 'Sandbox', state: 'ok', label: 'bwrap, socat, setpriv, openssl and ssh tools installed' },
      { section: 'Sandbox', state: 'fail', label: 'bwrap cannot create user namespaces', fix: 'sysctl' },
      { section: 'Node (SETI_NODE=split)', state: 'fail', label: 'no node listens on /run/seti/node.sock' },
      { section: 'Sandbox', state: 'fail', label: 'missing socat' },
    ]
    expect(mapChecks(checks, AT).missing).toEqual([
      {
        id: 'section-sandbox',
        label: 'Sandbox',
        reason: 'bwrap cannot create user namespaces (and 1 more)',
        state: 'fail',
        place: 'doctor',
      },
      {
        id: 'section-node',
        label: 'Node',
        reason: 'no node listens on /run/seti/node.sock',
        state: 'fail',
        place: 'doctor',
      },
    ])
  })

  it('gives every check a stable id: its setup key, else its section and place in it', () => {
    const report = mapChecks(
      [
        { section: 'Runtime', state: 'ok', label: 'node 24.1.0' },
        { section: 'Runtime', state: 'fail', label: 'UI not built', fix: 'pnpm build' },
        { section: 'GitHub', state: 'ok', label: 'gh signed in to github.com', key: 'github' },
      ],
      AT,
    )
    expect(report.checked_at).toBe(AT)
    expect(report.checks).toEqual([
      { id: 'runtime-1', section: 'Runtime', state: 'ok', label: 'node 24.1.0', fix: null },
      { id: 'runtime-2', section: 'Runtime', state: 'fail', label: 'UI not built', fix: 'pnpm build' },
      { id: 'github', section: 'GitHub', state: 'ok', label: 'gh signed in to github.com', fix: null },
    ])
  })
})

describe('the public access checks', () => {
  const ACCESS: PublicAccess = { hostname: 'seti.example.com', origin: 'https://seti.example.com', cloudflare: null }
  const CLOUDFLARE = { team: 'myteam.cloudflareaccess.com', aud: 'a'.repeat(64) }

  it('warns on the first-day card of Cloudflare Access with an empty SETI_ACCESS_EMAILS, and only then', () => {
    const open = publicAccessChecks({ ...ACCESS, cloudflare: { ...CLOUDFLARE, allowed: null } }, 'Network')
    expect(mapChecks(open, AT).missing).toEqual([
      {
        id: 'access',
        label: 'Access',
        reason: 'SETI_ACCESS_EMAILS is empty: until Require passkey is on, anyone Cloudflare Access lets in gets in',
        state: 'warn',
        place: 'doctor',
      },
    ])
    const listed = { ...CLOUDFLARE, allowed: new Set(['me@example.com']) }
    expect(mapChecks(publicAccessChecks({ ...ACCESS, cloudflare: listed }, 'Network'), AT).missing).toEqual([])
    expect(mapChecks(publicAccessChecks(ACCESS, 'Network'), AT).missing).toEqual([])
    expect(publicAccessChecks(null, 'Network')).toEqual([])
  })
})
