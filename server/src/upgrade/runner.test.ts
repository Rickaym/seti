import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { SETI_HOME } from '../config.js'
import { inUserSetiUnit, UPGRADE_UNIT, unitArgs, upgradeUnavailable } from './runner.js'

const UNIT_SCRIPT = path.resolve(import.meta.dirname, '../../../scripts/upgrade-unit.sh')
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'seti-upgrade-unit-'))

/** A release tree whose upgrade.sh only says what it was asked and exits with FAKE_EXIT. */
function fakeRelease(): string {
  const tree = fs.mkdtempSync(path.join(scratch, 'release-'))
  fs.mkdirSync(path.join(tree, 'scripts'))
  fs.copyFileSync(UNIT_SCRIPT, path.join(tree, 'scripts', 'upgrade-unit.sh'))
  fs.writeFileSync(
    path.join(tree, 'scripts', 'upgrade.sh'),
    [
      '#!/usr/bin/env bash',
      'printf "upgrade.sh %s\\n" "$*"',
      '[[ -z ${FAKE_VERIFIED:-} ]] || printf "%s\\n" "$FAKE_VERIFIED" >"$SETI_UPGRADE_VERIFIED"',
      'exit "${FAKE_EXIT:-0}"',
      '',
    ].join('\n'),
    { mode: 0o755 },
  )
  return tree
}

function runUnit(tree: string, args: string[], exit: number, { verified = '', stale = '' } = {}) {
  const home = fs.mkdtempSync(path.join(scratch, 'home-'))
  if (stale !== '') {
    fs.mkdirSync(path.join(home, 'upgrade'))
    fs.writeFileSync(path.join(home, 'upgrade', 'verified'), stale)
  }
  const env = { PATH: process.env.PATH, HOME: home, SETI_HOME: home, FAKE_EXIT: String(exit), FAKE_VERIFIED: verified }
  const result = spawnSync('/bin/bash', [path.join(tree, 'scripts', 'upgrade-unit.sh'), ...args], {
    env,
    encoding: 'utf8',
  })
  const read = (name: string) => {
    const file = path.join(home, 'upgrade', name)
    return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null
  }
  return { status: result.status, log: read('log'), exit: read('exit'), verified: read('verified') }
}

afterEach(() => {
  vi.unstubAllEnvs()
})

afterAll(() => {
  fs.rmSync(scratch, { recursive: true, force: true })
})

describe('the upgrade unit', () => {
  it('is started with a fixed unit, script and limit, and only the version the check found', () => {
    vi.stubEnv('PATH', '/usr/local/bin:/usr/bin:/bin')
    expect(unitArgs('/srv/seti/releases/seti-1.2.0/scripts/upgrade-unit.sh', '1.3.0')).toEqual([
      '--user',
      `--unit=${UPGRADE_UNIT}`,
      '--collect',
      '--quiet',
      '--description=Seti upgrade to 1.3.0',
      '--property=RuntimeMaxSec=3600',
      '--setenv=PATH=/usr/local/bin:/usr/bin:/bin',
      `--setenv=SETI_HOME=${SETI_HOME}`,
      '--',
      '/srv/seti/releases/seti-1.2.0/scripts/upgrade-unit.sh',
      '1.3.0',
    ])
    expect(UPGRADE_UNIT).toBe('seti-upgrade.service')
  })

  it('runs upgrade.sh --version beside it, keeps its output and records its exit status', () => {
    const tree = fakeRelease()
    expect(runUnit(tree, ['1.3.0'], 0)).toMatchObject({
      status: 0,
      log: 'upgrade.sh --version 1.3.0\n',
      exit: '0\n',
    })
    expect(runUnit(tree, ['1.3.0'], 3)).toMatchObject({ status: 3, exit: '3\n' })
  })

  it('hands upgrade.sh a verification file of its own, cleared of an earlier run first', () => {
    const tree = fakeRelease()
    expect(runUnit(tree, ['1.3.0'], 0, { stale: 'attestation\n' })).toMatchObject({ status: 0, verified: null })
    expect(runUnit(tree, ['1.3.0'], 0, { stale: 'attestation\n', verified: 'checksum' })).toMatchObject({
      verified: 'checksum\n',
    })
  })

  it('refuses anything but one plain version, and runs nothing then', () => {
    const tree = fakeRelease()
    for (const args of [[], ['1.3'], ['--rollback'], ['1.3.0', '--force'], ['1.3.0; id'], ['v1.3.0']]) {
      expect(runUnit(tree, args, 0)).toMatchObject({ status: 2, log: null, exit: null })
    }
  })

  it('keeps its folder and files to the owner', () => {
    const tree = fakeRelease()
    const home = fs.mkdtempSync(path.join(scratch, 'home-'))
    execFileSync('/bin/bash', [path.join(tree, 'scripts', 'upgrade-unit.sh'), '1.3.0'], {
      env: { PATH: process.env.PATH, HOME: home, SETI_HOME: home, FAKE_EXIT: '0' },
    })
    expect(fs.statSync(path.join(home, 'upgrade')).mode & 0o777).toBe(0o700)
    expect(fs.statSync(path.join(home, 'upgrade', 'exit')).mode & 0o777).toBe(0o600)
  })
})

describe('whether Update can run here', () => {
  it("needs Seti in the user's own seti.service, where upgrade.sh restarts it", () => {
    const manager = '/user.slice/user-1000.slice/user@1000.service'
    expect(inUserSetiUnit(`0::${manager}/app.slice/seti.service\n`)).toBe(true)
    expect(inUserSetiUnit(`12:cpu:/\n1:name=systemd:${manager}/seti.service\n0::/\n`)).toBe(true)
    for (const other of [
      `0::${manager}/app.slice/seti-node.service`,
      `0::${manager}/app.slice/seti.service/extra`,
      `0::${manager}/tmux-spawn-1.scope`,
      '0::/system.slice/seti.service',
      '0::/user.slice/user-1000.slice/session-3.scope',
    ]) {
      expect(inUserSetiUnit(other)).toBe(false)
    }
  })

  it('says why not on a git checkout and with update checks off', () => {
    expect(upgradeUnavailable()).toBe(
      'Seti runs from a git checkout, which upgrades with scripts/upgrade.sh on the host',
    )
    vi.stubEnv('SETI_UPDATE_CHECK', 'off')
    expect(upgradeUnavailable()).toBe('Update checks are off (SETI_UPDATE_CHECK=off)')
  })
})
