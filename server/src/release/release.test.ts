import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { MOD_API_VERSION } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { parseCommit } from '../commits.js'
import { prependSection, renderSection, sectionOf, upgradeNotes, upgradeNotesBetween } from './notes.js'
import { planRelease, writeRelease } from './plan.js'
import { nextVersion, parseVersion, releaseBump } from './version.js'

const commits = (...subjects: [string, string?][]) =>
  subjects.map(([subject, body]) => parseCommit(subject, body ?? ''))

describe('the next version', () => {
  it('takes the largest bump: breaking, then features, then fixes and speed-ups', () => {
    expect(releaseBump(commits(['fix: a (#1)'], ['perf: b (#2)']))).toBe('patch')
    expect(releaseBump(commits(['fix: a (#1)'], ['feat(ui): b (#2)']))).toBe('minor')
    expect(releaseBump(commits(['feat: a'], ['refactor!: b']))).toBe('major')
    expect(releaseBump(commits(['chore: a'], ['fix: b', 'BREAKING CHANGE: the old flag is gone']))).toBe('major')
  })

  it('makes no release from upkeep or dependency bumps alone', () => {
    const upkeep = commits(['chore: a'], ['docs: b'], ['test: c'], ['refactor: d'], ['ci: e'], ['fix(deps): f'])
    expect(releaseBump(upkeep)).toBeNull()
    expect(releaseBump(commits(['Initial import']))).toBeNull()
  })

  it('moves only the minor number for a breaking change before 1.0', () => {
    expect(nextVersion('0.4.2', 'major')).toBe('0.5.0')
    expect(nextVersion('0.4.2', 'minor')).toBe('0.5.0')
    expect(nextVersion('0.4.2', 'patch')).toBe('0.4.3')
    expect(nextVersion('1.4.2', 'major')).toBe('2.0.0')
    expect(nextVersion('1.4.2', 'minor')).toBe('1.5.0')
  })

  it('reads only plain X.Y.Z versions', () => {
    expect(parseVersion('1.2.3')).toEqual([1, 2, 3])
    expect(parseVersion('1.2')).toBeNull()
    expect(parseVersion('1.2.3-rc.1')).toBeNull()
    expect(parseVersion('01.2.3')).toBeNull()
    expect(() => nextVersion('next', 'patch')).toThrow(/X\.Y\.Z/)
  })
})

describe('the release notes', () => {
  it('reads upgrade notes from footers anywhere in a squash body', () => {
    const body = '* feat(db): index runs\n\nUpgrade-note: the first start migrates for about a minute\n\n* fix: x'
    expect(upgradeNotes(body)).toEqual(['the first start migrates for about a minute'])
    expect(upgradeNotes('BREAKING CHANGE: re-pair the Android app')).toEqual(['re-pair the Android app'])
    expect(upgradeNotes('no footer here')).toEqual([])
  })

  it('reads a footer wrapped over several lines as one note', () => {
    const body = [
      '* feat!: drop the registry',
      '',
      'BREAKING CHANGE: the /api/repos routes and',
      'the repo tools are removed.',
      'Refs: #12',
      '',
      '* fix: x',
      'Upgrade-note: sign in again once',
      '* test: y',
    ].join('\n')
    expect(upgradeNotes(body)).toEqual(['the /api/repos routes and the repo tools are removed.', 'sign in again once'])
  })

  it('groups features, fixes and speed-ups, with upgrade notes first, in ASCII', () => {
    const section = renderSection({
      version: '0.5.0',
      date: '2026-12-07',
      modApi: '1.38.0',
      first: false,
      commits: commits(
        [`feat(terminal): pinch to zoom ${String.fromCodePoint(0x2014)} remembered (#12)`],
        ['fix: login redirect (#13)', 'Upgrade-note: sign in again once'],
        ['perf: faster lists'],
        ['chore(deps): bump zod (#14)'],
        ['feat(api)!: drop the v1 routes (#15)'],
      ),
    })
    expect(section).toBe(
      [
        '## 0.5.0 - 2026-12-07',
        '',
        'Mod API 1.38.0.',
        '',
        '### Upgrade notes',
        '',
        '- sign in again once',
        '- drop the v1 routes',
        '',
        '### Features',
        '',
        '- terminal: pinch to zoom - remembered (#12)',
        '- api: drop the v1 routes (#15)',
        '',
        '### Fixes',
        '',
        '- login redirect (#13)',
        '',
        '### Performance',
        '',
        '- faster lists',
        '',
      ].join('\n'),
    )
  })

  it('finds a section and puts a new one above the newest', () => {
    const changelog = '# Changelog\n\nIntro.\n\n## 0.2.0 - 2026-12-01\n\nOld.\n'
    const next = prependSection(changelog, '## 0.3.0 - 2026-12-08\n\nNew.\n')
    expect(next).toBe('# Changelog\n\nIntro.\n\n## 0.3.0 - 2026-12-08\n\nNew.\n\n## 0.2.0 - 2026-12-01\n\nOld.\n')
    expect(sectionOf(next, '0.3.0')).toBe('New.\n')
    expect(sectionOf(next, '0.2.0')).toBe('Old.\n')
    expect(sectionOf(next, '0.1.0')).toBeNull()
    expect(prependSection('# Changelog\n\nIntro.\n', '## 0.1.0 - x\n')).toBe('# Changelog\n\nIntro.\n\n## 0.1.0 - x\n')
  })
})

const GIT_ENV = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' }
const IDENTITY = ['-c', 'user.name=Test', '-c', 'user.email=test@seti.invalid', '-c', 'tag.gpgSign=false']
const run = (dir: string, ...args: string[]) =>
  // eslint-disable-next-line sonarjs/no-os-command-from-path -- tests use the git on PATH
  execFileSync('git', [...IDENTITY, '-C', dir, ...args], { env: GIT_ENV, encoding: 'utf8' }).trim()

function seed(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'seti-release-'))
  fs.mkdirSync(path.join(dir, 'ea'))
  fs.writeFileSync(path.join(dir, 'package.json'), '{\n  "name": "seti",\n  "version": "0.1.0"\n}\n')
  fs.writeFileSync(path.join(dir, 'ea', 'pyproject.toml'), '[project]\nname = "seti-ea"\nversion = "0.1.0"\n')
  fs.writeFileSync(path.join(dir, 'ea', 'uv.lock'), '[[package]]\nname = "seti-ea"\nversion = "0.1.0"\n')
  fs.writeFileSync(path.join(dir, 'CHANGELOG.md'), '# Changelog\n\nIntro.\n')
  run(dir, 'init', '-q', '--initial-branch=main')
  run(dir, 'add', '.')
  run(dir, 'commit', '-q', '-m', 'chore: seed')
  return dir
}

const empty = (dir: string, message: string) => run(dir, 'commit', '-q', '--allow-empty', '-m', message)

describe('the upgrade notes between two releases', () => {
  it('lists each release after the installed one up to the target, oldest first', () => {
    const changelog = [
      '# Changelog',
      '',
      '## 0.4.0 - 2026-12-09',
      '',
      '### Upgrade notes',
      '',
      '- re-pair the Android app',
      '',
      '### Fixes',
      '',
      '- a fix',
      '',
      '## 0.3.0 - 2026-12-08',
      '',
      '### Features',
      '',
      '- a feature',
      '',
      '## 0.2.0 - 2026-12-07',
      '',
      '### Upgrade notes',
      '',
      '- already applied',
      '',
    ].join('\n')
    expect(upgradeNotesBetween(changelog, '0.2.0', '0.4.0')).toEqual([
      { version: '0.3.0', notes: [] },
      { version: '0.4.0', notes: ['re-pair the Android app'] },
    ])
    expect(upgradeNotesBetween(changelog, '0.4.0', '0.4.0')).toEqual([])
  })
})

describe('planning a release', () => {
  it('releases the version package.json states when no release was tagged yet', async () => {
    const dir = seed()
    empty(dir, 'feat: grid (#1)')
    const plan = await planRelease(dir)
    expect(plan).toMatchObject({ version: '0.1.0', tag: 'v0.1.0', previous: null, first: true, releasable: true })
    writeRelease(dir, plan, '2026-12-07')
    const changelog = fs.readFileSync(path.join(dir, 'CHANGELOG.md'), 'utf8')
    expect(sectionOf(changelog, '0.1.0')).toMatch(
      /^Mod API .*\n\nThe first versioned release of Seti\..*\n\n### Features\n\n- grid \(#1\)\n$/,
    )
  })

  it('bumps from the last tag, writes every version and makes nothing from upkeep', async () => {
    const dir = seed()
    run(dir, 'tag', 'v0.1.0')
    empty(dir, 'chore: tidy')
    expect(await planRelease(dir)).toMatchObject({ version: '0.1.0', releasable: false })
    empty(dir, 'fix(ea): calls (#2)')
    empty(dir, 'feat: grid (#3)')
    const plan = await planRelease(dir)
    expect(plan).toMatchObject({ version: '0.2.0', tag: 'v0.2.0', previous: '0.1.0', releasable: true })
    expect(plan.commits).toHaveLength(3)
    writeRelease(dir, plan, '2026-12-08')
    const read = (file: string) => fs.readFileSync(path.join(dir, file), 'utf8')
    expect(read('package.json')).toContain('"version": "0.2.0"')
    expect(read('ea/pyproject.toml')).toContain('version = "0.2.0"')
    expect(read('ea/uv.lock')).toContain('name = "seti-ea"\nversion = "0.2.0"')
    expect(read('CHANGELOG.md')).toContain(
      `## 0.2.0 - 2026-12-08\n\nMod API ${MOD_API_VERSION}.\n\n### Features\n\n- grid (#3)\n\n### Fixes\n\n- ea: calls (#2)\n`,
    )
  })
})

describe("Seti's own version files", () => {
  const root = path.resolve(import.meta.dirname, '../../..')
  const read = (file: string) => fs.readFileSync(path.join(root, file), 'utf8')

  it('state the one product version and keep the changelog ASCII', () => {
    const version = (JSON.parse(read('package.json')) as { version: string }).version
    expect(parseVersion(version)).not.toBeNull()
    expect(read('ea/pyproject.toml')).toMatch(new RegExp(`^version = "${version}"$`, 'm'))
    expect(read('ea/uv.lock')).toContain(`name = "seti-ea"\nversion = "${version}"`)
    expect(read('CHANGELOG.md')).toMatch(/^[\x20-\x7e\n]*$/)
  })

  it('ship service units that name no maintainer layout', () => {
    for (const unit of ['seti.service', 'seti-ea.service', 'seti-node.service', 'cloudflared.service']) {
      expect(read(`deploy/${unit}`)).not.toMatch(/seti-live|zsh|\/home\//)
    }
    expect(read('deploy/seti.service')).toContain('ExecStart=@SETI_ROOT@/scripts/start.sh')
  })

  it('name one repository in package.json and the installer', () => {
    const repository = (JSON.parse(read('package.json')) as { repository: { url: string } }).repository.url
    const installer = /SETI_REPO="\$\{SETI_REPO:-([^}]+)\}"/.exec(read('scripts/install.sh'))?.[1]
    expect(installer?.toLowerCase()).toBe(repository.toLowerCase())
  })
})
