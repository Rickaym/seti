import {
  diskHoldsText,
  floorDistanceText,
  pushHealthOf,
  type BackupHealth,
  type DiskHealth,
  type LaunchCanary,
  type PushDevice,
} from '@seti/shared'
import { backupHealth } from './backup-health.js'
import { PUBLIC_ACCESS } from './config.js'
import { sql } from './db.js'
import { diskHealth } from './disk-watch.js'
import { canaryCheck } from './doctor-run.js'
import type { Check } from './doctor.js'
import { lastCanary } from './launch-canary.js'
import { passkeyRows } from './store/auth.js'
import { doctorProbes } from './store/doctor.js'
import { pushDevices } from './store/notifications.js'

/** What the running server knows about the install beyond the host: sign-in, push, agents. */
export interface SetupFacts {
  /** The public hostname, or null when Seti answers only where it listens. */
  publicHost: string | null
  passkeys: number
  devices: readonly PushDevice[]
  anyAgent: boolean
  backup: BackupHealth
  disk: DiskHealth
  canary: LaunchCanary | null
  at: number
}

function passkeyCheck({ publicHost, passkeys }: SetupFacts): Check {
  const section = 'Sign-in'
  if (publicHost === null) {
    return { section, state: 'info', label: 'no public hostname: the local token and paired devices sign in' }
  }
  if (passkeys > 0) {
    const count = passkeys === 1 ? '1 passkey signs' : `${String(passkeys)} passkeys sign`
    return { section, state: 'ok', label: `${count} in on ${publicHost}`, key: 'passkey' }
  }
  const label = `no passkey yet, so no browser on ${publicHost} can sign in with one`
  return { section, state: 'warn', label, fix: 'Settings, Sign-in: Add passkey', key: 'passkey' }
}

function pushCheck({ devices, at }: SetupFacts): Check {
  const base = { section: 'Notifications', key: 'push' } as const
  if (devices.length === 0) {
    const label = 'no device takes push notifications, so an agent that needs you waits unseen'
    return { ...base, state: 'warn', label, fix: 'Settings, Notifications: turn push on for this device' }
  }
  const health = pushHealthOf(devices, at)
  if (health.level === 'failing') {
    const why = health.last_error === null ? '' : `; last answer: ${health.last_error}`
    const label = `Push failing: no device has taken a push notification for a day or more${why}`
    return { ...base, state: 'fail', label, fix: 'Settings, Notifications' }
  }
  const count = devices.length === 1 ? '1 device' : `${String(devices.length)} devices`
  return { ...base, state: 'ok', label: `push reaches ${count}` }
}

function agentCheck({ anyAgent }: SetupFacts): Check {
  const base = { section: 'Agents', key: 'first-agent' } as const
  return anyAgent
    ? { ...base, state: 'ok', label: 'agents started' }
    : {
        ...base,
        state: 'warn',
        label: 'no agent yet: start one on a repo',
        fix: 'New agent, from Home or the agent list',
      }
}

/** Off and waiting are normal; only a backup that failed, aged or shares the data's disk warns. */
function backupCheck({ backup }: SetupFacts): Check {
  const base = { section: 'Backups', key: 'backup' } as const
  if (backup.level === 'warning') {
    return { ...base, state: 'warn', label: `${backup.reasons.join('. ')}.`, fix: 'Settings, Storage' }
  }
  const label = { off: 'backups off', waiting: 'no backup yet', ok: `backups go to ${backup.folder}` }[backup.level]
  return { ...base, state: backup.level === 'ok' ? 'ok' : 'info', label }
}

function diskCheck({ disk }: SetupFacts): Check {
  const base = { section: 'Disk', key: 'disk' } as const
  const floor = disk.floor.disk
  if (floor === null) {
    return { ...base, state: 'info', label: 'disks not read yet' }
  }
  const line = `${diskHoldsText(floor.holds)}: ${floorDistanceText(floor)}`
  return disk.floor.under
    ? { ...base, state: 'fail', label: `New work waits for disk space. ${line}`, fix: 'Settings, Storage' }
    : { ...base, state: 'ok', label: line }
}

/** The first-day checks only the running server can make, in the order the card lists them. */
export function setupChecks(facts: SetupFacts): Check[] {
  const checks = [passkeyCheck(facts), pushCheck(facts), agentCheck(facts), backupCheck(facts), diskCheck(facts)]
  return facts.canary === null ? checks : [...checks, canaryCheck(facts.canary)]
}

export async function readSetupFacts(): Promise<SetupFacts> {
  const [passkeys, devices, anyAgent, backup] = await Promise.all([
    passkeyRows.count(),
    pushDevices.list(),
    doctorProbes.anyAgent(sql),
    backupHealth(),
  ])
  const publicHost = PUBLIC_ACCESS === null ? null : new URL(PUBLIC_ACCESS.origin).host
  return { publicHost, passkeys, devices, anyAgent, backup, disk: diskHealth(), canary: lastCanary(), at: Date.now() }
}
