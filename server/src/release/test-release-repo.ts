import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const GIT_ENV = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', TZ: 'UTC' }
const IDENTITY = ['-c', 'user.name=Test', '-c', 'user.email=test@seti.invalid']

/** Runs a program in `dir` with git's own config out of the way. */
export const run = (dir: string, command: string, ...args: string[]) =>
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
  'scripts/install-steps.sh': '# shellcheck shell=bash\n',
  'scripts/release.sh': '# shellcheck shell=bash\n',
  'scripts/seti': '#!/usr/bin/env bash\n',
  'scripts/upgrade.sh': '#!/usr/bin/env bash\n',
  'scripts/upgrade-unit.sh': '#!/usr/bin/env bash\n',
  'scripts/start.sh': '#!/usr/bin/env bash\n',
  'scripts/lib.sh': '# shellcheck shell=bash\n',
  'scripts/lint.mjs': '\n',
  'e2e/tests/a.spec.ts': '\n',
}

/** A small repository with every path a release archive takes, at version 0.3.0, UI built. */
export function seedReleaseRepo(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'seti-archive-'))
  for (const [file, text] of Object.entries(FILES)) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true })
    fs.writeFileSync(path.join(dir, file), text)
  }
  run(dir, 'git', 'init', '-q', '--initial-branch=main')
  run(dir, 'git', ...IDENTITY, 'add', '.')
  run(dir, 'git', ...IDENTITY, 'commit', '-q', '-m', 'chore: seed', '--date=2026-12-01T10:00:00Z')
  run(
    dir,
    'git',
    ...IDENTITY,
    'commit',
    '-q',
    '--allow-empty',
    '-m',
    'feat: grid (#2)\n\nCo-authored-by: A <a@example.invalid>',
  )
  fs.mkdirSync(path.join(dir, 'ui', 'dist'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'ui', 'dist', 'index.html'), '<!doctype html>\n')
  return dir
}
