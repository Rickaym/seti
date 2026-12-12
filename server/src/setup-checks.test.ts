import { BACKUP_OFF, NO_DISK_HEALTH, type DiskHealth, type PushDevice } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { setupChecks, type SetupFacts } from './setup-checks.js'

const AT = Date.parse('2026-12-01T10:00:00.000Z')
const DAY = 24 * 60 * 60 * 1000

const fresh: SetupFacts = {
  publicHost: null,
  passkeys: 0,
  devices: [],
  anyAgent: false,
  backup: BACKUP_OFF,
  disk: NO_DISK_HEALTH,
  canary: null,
  at: AT,
}

const device = (failingSince: string | null): PushDevice => ({
  device_id: 'd1',
  label: 'Phone',
  created_at: new Date(AT - 3 * DAY).toISOString(),
  delivered_at: null,
  failed_at: failingSince,
  failing_since: failingSince,
  last_error: failingSince === null ? null : '410 Gone',
  seen_at: null,
})

const byKey = (facts: SetupFacts) => new Map(setupChecks(facts).map((check) => [check.key ?? check.section, check]))

describe('setupChecks', () => {
  it('on a fresh install asks for push and a first agent, and keeps a local-only sign-in normal', () => {
    const checks = byKey(fresh)
    expect(checks.get('Sign-in')?.state).toBe('info')
    expect(checks.get('push')?.state).toBe('warn')
    expect(checks.get('first-agent')?.state).toBe('warn')
    expect(checks.get('backup')).toMatchObject({ state: 'info', label: 'backups off' })
    expect(checks.get('disk')?.state).toBe('info')
    expect(checks.has('canary')).toBe(false)
  })

  it('asks for a passkey only when Seti has a public hostname', () => {
    expect(byKey({ ...fresh, publicHost: 'seti.example.com' }).get('passkey')).toMatchObject({
      state: 'warn',
      label: 'no passkey yet, so no browser on seti.example.com can sign in with one',
    })
    expect(byKey({ ...fresh, publicHost: 'seti.example.com', passkeys: 1 }).get('passkey')).toMatchObject({
      state: 'ok',
      label: '1 passkey signs in on seti.example.com',
    })
  })

  it('fails push once every device has failed for a day, in the words the status bar uses', () => {
    const failing = byKey({ ...fresh, devices: [device(new Date(AT - 2 * DAY).toISOString())] }).get('push')
    expect(failing?.state).toBe('fail')
    expect(failing?.label).toMatch(/^Push failing: .+; last answer: 410 Gone$/)
    expect(byKey({ ...fresh, devices: [device(null)] }).get('push')).toMatchObject({ state: 'ok' })
  })

  it('warns on a backup with reasons and fails under the disk floor, as their health lines do', () => {
    const backup = { ...BACKUP_OFF, level: 'warning' as const, reasons: ['The last backup failed: ENOSPC'] }
    const under: DiskHealth = {
      ...NO_DISK_HEALTH,
      floor: {
        ...NO_DISK_HEALTH.floor,
        under: true,
        disk: {
          path: '/',
          holds: ['data'],
          free_bytes: 8e9,
          floor_bytes: 10e9,
          clear_bytes: 12e9,
          critical_bytes: 2e9,
        },
      },
    }
    const checks = byKey({ ...fresh, anyAgent: true, backup, disk: under })
    expect(checks.get('backup')).toMatchObject({ state: 'warn', label: 'The last backup failed: ENOSPC.' })
    expect(checks.get('disk')?.state).toBe('fail')
    expect(checks.get('disk')?.label).toMatch(/^New work waits for disk space\. Seti's data: .+ under the .+ floor$/)
    expect(checks.get('first-agent')?.state).toBe('ok')
  })

  it('reads the launch canary from its latest run', () => {
    const canary = {
      state: 'failed' as const,
      trigger: 'upgrade' as const,
      at: new Date(AT).toISOString(),
      reason: 'bwrap: setting up uid map: Permission denied',
      launches: [],
      line: 'Launch check failed after the upgrade: bwrap: setting up uid map: Permission denied.',
    }
    expect(byKey({ ...fresh, canary }).get('canary')).toMatchObject({ state: 'fail', label: canary.line })
  })
})
