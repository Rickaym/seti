import { execFile } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'
import { SETI_HOME, SETI_SOURCE_DIR } from '../config.js'
import { installedRelease, type ReleaseInfo } from '../release-install.js'

const exec = promisify(execFile)

/** The transient user unit Update runs the upgrade in; one fixed name keeps it to one at a time. */
export const UPGRADE_UNIT = 'seti-upgrade.service'
/** How long the unit may run before systemd stops it; `seti upgrade` itself takes minutes. */
const RUNTIME_MAX_S = 3600
const SYSTEMCTL_TIMEOUT_MS = 15_000
/** Seti's own process inside the user's systemd manager, as the installer's unit runs it. */
const USER_SETI_CGROUP =
  /^(?:0::|\d+:name=systemd:)\/user\.slice\/(?:[\w@.-]+\/)*user@\d+\.service\/(?:[\w@.-]+\/)*seti\.service$/m
const SYSTEM_BINS = ['/usr/bin', '/bin']
/** What the unit's own environment adds to the user manager's: no secret, only where things are. */
const PASSED_ENV = ['PATH', 'SETI_HOME'] as const
/** What systemd-run itself needs to reach the user manager. */
const CLIENT_ENV = ['HOME', 'XDG_RUNTIME_DIR', 'DBUS_SESSION_BUS_ADDRESS'] as const

/** The release this Seti runs, or null for a git checkout. */
export const runningRelease = (): ReleaseInfo | null => installedRelease(SETI_SOURCE_DIR)

/** The script of the running release that the unit starts, at its real path. */
const unitScript = (): string => path.join(fs.realpathSync(SETI_SOURCE_DIR), 'scripts', 'upgrade-unit.sh')

/** The first of /usr/bin and /bin that holds `name`, so no PATH entry decides what runs. */
function systemBinary(name: string): string | null {
  return SYSTEM_BINS.map((dir) => path.join(dir, name)).find((file) => fs.existsSync(file)) ?? null
}

/** Whether a /proc/<pid>/cgroup file places the process in the user's seti.service. */
export const inUserSetiUnit = (cgroup: string): boolean => USER_SETI_CGROUP.test(cgroup)

function ownCgroup(): string {
  try {
    return fs.readFileSync('/proc/self/cgroup', 'utf8')
  } catch {
    return ''
  }
}

/** Why Update cannot upgrade this Seti, so About shows `seti upgrade` instead; null when it can. */
export function upgradeUnavailable(): string | null {
  if (process.env.SETI_UPDATE_CHECK === 'off') {
    return 'Update checks are off (SETI_UPDATE_CHECK=off)'
  }
  if (runningRelease() === null) {
    return 'Seti runs from a git checkout, which upgrades with scripts/upgrade.sh on the host'
  }
  if (!inUserSetiUnit(ownCgroup()) || systemBinary('systemd-run') === null) {
    return 'Seti does not run as seti.service under systemd here, so it cannot restart itself'
  }
  if (!fs.existsSync(unitScript())) {
    return 'This release has no scripts/upgrade-unit.sh'
  }
  return null
}

function pick(names: readonly string[], extra: Record<string, string> = {}): Record<string, string> {
  const picked: Record<string, string> = {}
  for (const name of names) {
    const value = extra[name] ?? process.env[name]
    if (value !== undefined && value !== '') {
      picked[name] = value
    }
  }
  return picked
}

/** The whole systemd-run command line: a fixed unit, script and limit, and only the version. */
export function unitArgs(script: string, version: string): string[] {
  const passed = pick(PASSED_ENV, { SETI_HOME })
  return [
    '--user',
    `--unit=${UPGRADE_UNIT}`,
    '--collect',
    '--quiet',
    `--description=Seti upgrade to ${version}`,
    `--property=RuntimeMaxSec=${String(RUNTIME_MAX_S)}`,
    ...Object.entries(passed).map(([name, value]) => `--setenv=${name}=${value}`),
    '--',
    script,
    version,
  ]
}

const clientEnv = () => pick(CLIENT_ENV)

/** Starts the upgrade to `version` in its own unit, which outlives seti.service restarting. */
export async function startUnit(version: string): Promise<void> {
  const run = systemBinary('systemd-run')
  if (run === null) {
    throw new Error('systemd-run is missing')
  }
  await exec(run, unitArgs(unitScript(), version), { timeout: SYSTEMCTL_TIMEOUT_MS, env: clientEnv() })
}

/** Whether the upgrade unit is still running. */
export async function unitActive(): Promise<boolean> {
  const ctl = systemBinary('systemctl')
  if (ctl === null) {
    return false
  }
  try {
    await exec(ctl, ['--user', 'is-active', '--quiet', UPGRADE_UNIT], {
      timeout: SYSTEMCTL_TIMEOUT_MS,
      env: clientEnv(),
    })
    return true
  } catch {
    return false
  }
}
