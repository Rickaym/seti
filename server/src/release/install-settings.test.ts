import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const SCRIPTS = path.resolve(import.meta.dirname, '../../../scripts')

/** Runs the installer's settings step in a scratch home, as `install.sh --port <port>` would. */
function settingsFile(port: string, eaEnv?: string): { seti: string; ea: string | null; eaMode: number | null } {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'seti-settings-home-'))
  const setiHome = path.join(home, '.seti')
  fs.mkdirSync(setiHome, { mode: 0o700 })
  if (eaEnv !== undefined) {
    fs.writeFileSync(path.join(setiHome, 'ea.env'), eaEnv, { mode: 0o600 })
  }
  const script = `set -euo pipefail; . "${SCRIPTS}/lib.sh"; . "${SCRIPTS}/install-steps.sh"; settings_file`
  // eslint-disable-next-line sonarjs/no-os-command-from-path -- tests use the bash on PATH
  const run = spawnSync('bash', ['-c', script], {
    env: {
      PATH: process.env.PATH,
      HOME: home,
      SETI_HOME: setiHome,
      NO_COLOR: '1',
      PORT_ARG: port,
      DATABASE_SETTING: '',
      SPLIT_NODE: '0',
      REDIS_ON: '0',
    },
    encoding: 'utf8',
  })
  expect(run.status, run.stderr).toBe(0)
  const eaFile = path.join(setiHome, 'ea.env')
  const exists = fs.existsSync(eaFile)
  return {
    seti: fs.readFileSync(path.join(setiHome, 'seti.env'), 'utf8'),
    ea: exists ? fs.readFileSync(eaFile, 'utf8') : null,
    eaMode: exists ? fs.statSync(eaFile).mode & 0o777 : null,
  }
}

describe('install.sh settings', () => {
  it('points the EA at Seti on the port --port chose', () => {
    const { seti, ea, eaMode } = settingsFile('3106')
    expect(seti).toContain('SETI_PORT=3106\n')
    expect(ea).toBe('SETI_API=http://127.0.0.1:3106\n')
    expect(eaMode).toBe(0o600)
  })

  it('writes no EA settings on the default port', () => {
    expect(settingsFile('').ea).toBeNull()
    expect(settingsFile('3006').ea).toBeNull()
  })

  it('keeps an SETI_API the EA settings already set', () => {
    const own = 'EA_MODEL=other\nSETI_API=http://127.0.0.1:4000\n'
    expect(settingsFile('3106', own).ea).toBe(own)
  })
})
