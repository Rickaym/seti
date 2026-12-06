import { execFileSync } from 'node:child_process'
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

const GIT_ENV = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', TZ: 'UTC' }
const IDENTITY = ['-c', 'user.name=Test', '-c', 'user.email=test@seti.invalid']

const run = (dir: string, command: string, ...args: string[]) =>
  execFileSync(command, args, { cwd: dir, env: GIT_ENV, encoding: 'utf8' }).trim()

const FILES: Record<string, string> = {
  'package.json':
    '{\n  "name": "seti",\n  "version": "0.3.0",\n  "repository": { "url": "https://example.invalid/seti.git" }\n}\n',
  'CHANGELOG.md': '# Changelog\n',
  LICENSE: 'license\n',
  'README.md': '# Seti\n',
  'SECURITY.md': 'security\n',
  'pnpm-lock.yaml': 'lockfileVersion: 9.0\n',
  'pnpm-workspace.yaml': 'packages: []\n',
  '.npmrc': 'engine-strict=true\n',
  '.nvmrc': '24\n',
  'tsconfig.base.json': '{}\n',
  'server/src/index.ts': 'export {}\n',
  'server/src/index.test.ts': 'export {}\n',
  'server/src/test-db.ts': 'export {}\n',
  'shared/src/index.ts': 'export {}\n',
  'packages/mod-api/src/index.ts': 'export {}\n',
  'mods/grid/seti-mod.json': '{}\n',
  'ea/pyproject.toml': '[project]\n',
  'ea/tests/test_x.py': '\n',
  'deploy/seti.service': '[Unit]\n',
  'deploy/demo/Dockerfile': 'FROM scratch\n',
  'docs/setup.md': '# Setup\n',
  'scripts/install.sh': '#!/usr/bin/env bash\n',
  'scripts/upgrade.sh': '#!/usr/bin/env bash\n',
  'scripts/start.sh': '#!/usr/bin/env bash\n',
  'scripts/lib.sh': '# shellcheck shell=bash\n',
  'scripts/lint.mjs': '\n',
  'e2e/tests/a.spec.ts': '\n',
}

function seed(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'seti-archive-'))
  for (const [file, text] of Object.entries(FILES)) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true })
    fs.writeFileSync(path.join(dir, file), text)
  }
  run(dir, 'git', 'init', '-q', '--initial-branch=main')
  run(dir, 'git', ...IDENTITY, 'add', '.')
  run(dir, 'git', ...IDENTITY, 'commit', '-q', '-m', 'chore: seed', '--date=2026-12-01T10:00:00Z')
  run(dir, 'git', ...IDENTITY, 'commit', '-q', '--allow-empty', '-m', 'feat: grid (#2)')
  fs.mkdirSync(path.join(dir, 'ui', 'dist'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'ui', 'dist', 'index.html'), '<!doctype html>\n')
  return dir
}

describe('the release archive', () => {
  it('holds what an install runs, leaves out tests and development files, and repeats exactly', async () => {
    const dir = seed()
    const first = await buildArchive(dir, path.join(dir, 'out-1'))
    const second = await buildArchive(dir, path.join(dir, 'out-2'))
    expect(path.basename(first.archive)).toBe('seti-0.3.0.tar.gz')
    expect(fs.readFileSync(first.archive)).toEqual(fs.readFileSync(second.archive))
    expect(fs.readFileSync(first.sums, 'utf8')).toMatch(/^[0-9a-f]{64} {2}seti-0\.3\.0\.tar\.gz\n$/)

    const entries = run(dir, 'tar', '-tzf', first.archive).split('\n')
    expect(entries).toEqual(
      expect.arrayContaining([
        'seti-0.3.0/server/src/index.ts',
        'seti-0.3.0/ui/dist/index.html',
        'seti-0.3.0/release.json',
        'seti-0.3.0/changelog.json',
        'seti-0.3.0/scripts/install.sh',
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
    expect(update.state).toBe('unknown')
    expect(update.error).toMatch(/release 0\.3\.0/)
  })
})
