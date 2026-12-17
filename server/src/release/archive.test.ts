import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { MOD_API_VERSION } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { asMod } from '../access.js'
import { readChangelog } from '../changelog.js'
import { versionApi } from '../mods/version.js'
import { installedRelease } from '../release-install.js'
import { checkForUpdate } from '../update-check.js'
import { buildArchive } from './archive.js'
import { run, seedReleaseRepo as seed } from './test-release-repo.js'

describe('the release archive', () => {
  it('holds what an install runs, leaves out tests and development files, and repeats exactly', async () => {
    const dir = seed()
    const first = await buildArchive(dir, path.join(dir, 'out-1'))
    const second = await buildArchive(dir, path.join(dir, 'out-2'))
    expect(path.basename(first.archive)).toBe('seti-0.3.0.tar.gz')
    expect(fs.readFileSync(first.archive)).toEqual(fs.readFileSync(second.archive))
    expect(fs.readFileSync(first.sums, 'utf8')).toMatch(
      /^[0-9a-f]{64} {2}install\.sh\n[0-9a-f]{64} {2}seti-0\.3\.0\.tar\.gz\n$/,
    )

    const entries = run(dir, 'tar', '-tzf', first.archive).split('\n')
    expect(entries).toEqual(
      expect.arrayContaining([
        'seti-0.3.0/server/src/index.ts',
        'seti-0.3.0/ui/dist/index.html',
        'seti-0.3.0/release.json',
        'seti-0.3.0/changelog.json',
        'seti-0.3.0/scripts/install.sh',
        'seti-0.3.0/scripts/upgrade-unit.sh',
      ]),
    )
    const leftOut = /\.test\.ts$|test-db|ea\/tests|deploy\/demo|lint\.mjs|e2e|\.git\/|out-1/
    expect(entries.filter((entry) => leftOut.test(entry))).toEqual([])
  })

  it('unpacks into a Seti that knows its release and history without git', async () => {
    const dir = seed()
    const { archive } = await buildArchive(dir, path.join(dir, 'out'))
    const unpacked = fs.mkdtempSync(path.join(os.tmpdir(), 'seti-unpacked-'))
    run(unpacked, 'tar', '-xzf', archive)
    const root = path.join(unpacked, 'seti-0.3.0')
    const head = run(dir, 'git', 'rev-parse', 'HEAD')

    expect(installedRelease(root)).toMatchObject({
      version: '0.3.0',
      commit: head,
      modApi: MOD_API_VERSION,
      repository: 'https://example.invalid/seti',
    })
    const log = await readChangelog(root, 10)
    expect(log.version).toMatchObject({ commit: head, release: '0.3.0' })
    expect(log.entries.map((entry) => entry.body).join('')).not.toContain('@')
    expect(log.entries.map((entry) => [entry.type, entry.description, entry.pr])).toEqual([
      ['feat', 'grid', 2],
      ['chore', 'seed', null],
    ])
    const status = await versionApi(
      async (fn) => asMod({ id: 'whats-new', grants: ['seti.version'] }, fn),
      root,
    ).status()
    expect(status.version?.release).toBe('0.3.0')
    const update = await checkForUpdate(root)
    expect(update).toMatchObject({ state: 'unknown', command: 'seti upgrade', release: null })
    expect(update.error).toMatch(/^Could not reach the release host/)
  })
})
