import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { dropTempHome, makeTempHome, sweepTempHomes } from './codex-temp-homes.js'
import { withoutPaths } from './drop-owned-dir.js'
import { OWNED_ROOTS } from './owned-dirs.js'
import { endGroup } from './process-group.js'
import { auditEvents } from './store/audit.js'

const root = OWNED_ROOTS.codexAccount
const TWO_HOURS_AGO = new Date(Date.now() - 2 * 60 * 60_000)

function age(name: string): void {
  fs.utimesSync(path.join(root, name), TWO_HOURS_AGO, TWO_HOURS_AGO)
}

function oldFolder(name: string): void {
  fs.mkdirSync(path.join(root, name, '.tmp'), { recursive: true })
  fs.writeFileSync(path.join(root, name, '.tmp', 'state'), 'x'.repeat(1000))
  age(name)
}

const names = () => fs.readdirSync(root).filter((name) => name !== '.doomed')

describe('the sweep of temporary Codex homes', () => {
  beforeEach(() => {
    fs.rmSync(root, { recursive: true, force: true })
    fs.mkdirSync(root, { recursive: true })
  })

  it('removes old leftovers of the three kinds and records one count without names', async () => {
    const old = Array.from({ length: 10 }, (_, i) => `limits-aaaa${String(i).padStart(2, '0')}`)
    for (const name of [...old, 'pending-bbbbbb', 'refresh-cccccc']) {
      oldFolder(name)
    }
    await Promise.all([sweepTempHomes(), sweepTempHomes()])
    expect(names()).toEqual([])
    const entry = await auditEvents.latest('system.runtime_swept')
    expect(entry?.detail).toMatchObject({ runtime: 'codex', count: 12 })
    expect(Number(entry?.detail.bytes)).toBeGreaterThanOrEqual(12_000)
    expect(JSON.stringify(entry)).not.toMatch(/limits-|pending-|refresh-/)
  })

  it('never touches a login or anything else in the folder', async () => {
    const others = ['login', 'limits', 'limits-', 'limits-abc', 'limits-abcdefg', 'my-limits-abcdef', 'Limits-abcdef']
    for (const name of [...others, 'refresh-abcdef.bak', 'pending-abc_ef']) {
      oldFolder(name)
    }
    fs.writeFileSync(path.join(root, 'auth.json'), '{}')
    fs.writeFileSync(path.join(root, 'limits-ffffff'), 'a file')
    age('limits-ffffff')
    fs.symlinkSync(path.join(root, 'login'), path.join(root, 'limits-llllll'))
    fs.lutimesSync(path.join(root, 'limits-llllll'), TWO_HOURS_AGO, TWO_HOURS_AGO)
    const before = names()
    await sweepTempHomes()
    expect(names()).toEqual(before)
    expect(fs.existsSync(path.join(root, 'login', '.tmp', 'state'))).toBe(true)
  })

  it('leaves a young home, one a read holds and one a process works in', async () => {
    fs.mkdirSync(path.join(root, 'limits-yyyyyy'))
    const held = makeTempHome('pending')
    age(path.basename(held))
    oldFolder('refresh-dddddd')
    const user = spawn('/bin/sleep', ['60'], { cwd: path.join(root, 'refresh-dddddd', '.tmp'), detached: true })
    const { pid } = user
    if (pid === undefined) {
      throw new Error('sleep did not start')
    }
    const log = vi.spyOn(process.stderr, 'write').mockReturnValue(true)
    try {
      await sweepTempHomes()
      await sweepTempHomes()
      expect(new Set(names())).toEqual(new Set(['limits-yyyyyy', path.basename(held), 'refresh-dddddd']))
      const lines = log.mock.calls.map(([line]) => String(line)).filter((line) => line.startsWith('folders:'))
      expect(lines).toEqual([`folders: a codexAccount folder stays: process ${String(pid)} works in the folder\n`])
    } finally {
      log.mockRestore()
      await endGroup(pid)
    }
    await sweepTempHomes()
    await dropTempHome(held)
    expect(names()).toEqual(['limits-yyyyyy'])
  })
})

it('keeps paths out of the reason a folder stayed', () => {
  expect(withoutPaths('/r/a', 'process 4 works in /r/a/private/name')).toBe('process 4 works in the folder')
  expect(withoutPaths('/r/a', "ENOTEMPTY: directory not empty, rmdir '/r/b'")).toBe(
    'ENOTEMPTY: directory not empty, rmdir',
  )
  expect(withoutPaths('/r/a', '/r/a is a symlink')).toBe('the folder is a symlink')
})
