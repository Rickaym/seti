import { execFile } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { afterAll, describe, expect, it } from 'vitest'
import { shimmedPath, writeGitShim } from './git-shim.js'

const run = promisify(execFile)

const FAKE_GIT = [
  '#!/bin/sh',
  'case ${FAKE:-} in',
  '  exit) exit 7 ;;',
  '  stdin) exec cat ;;',
  '  signal) kill -TERM $$ ;;',
  'esac',
  'for arg do printf "%s\\n" "$arg"; done',
  '',
].join('\n')

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'seti-git-shim-'))
const shims = writeGitShim(path.join(root, 'shims'))
const copy = writeGitShim(path.join(root, 'copy'))
const fake = path.join(root, 'fake')
fs.mkdirSync(fake)
fs.writeFileSync(path.join(fake, 'git'), FAKE_GIT, { mode: 0o755 })

afterAll(() => {
  fs.rmSync(root, { recursive: true, force: true })
})

/** The arguments the fake git received through the shim, one per entry. */
async function received(args: string[], searchPath = `${shims}:${fake}:/usr/bin:/bin`): Promise<string[]> {
  const { stdout } = await run(path.join(shims, 'git'), args, { env: { PATH: searchPath } })
  return stdout.split('\n').slice(0, -1)
}

const GH = 'https://github.com/o/r.git'

describe('the git shim', () => {
  it.each([
    [['clone', GH]],
    [['clone', 'git@github.com:o/r.git', 'a folder with spaces']],
    [['-C', 'some dir', 'clone', 'https://gitlab.com/g/p']],
    [['-c', 'http.extraHeader=x', 'clone', '--branch', 'main', 'https://user@bitbucket.org/o/r.git']],
    [['clone', '-b', 'dev', '--quiet', '--', 'https://codeberg.org/o/r']],
    [['clone', '--single-branch', '--recurse-submodules', 'ssh://git@github.com:22/o/r.git']],
    [['clone', '-o', 'https://example.com/x', '--config=core.x=1', GH]],
    [['--no-pager', 'clone', '-j4', 'github.com:o/r']],
  ])('adds the filter right after clone in %j', async (args) => {
    const at = args.indexOf('clone') + 1
    expect(await received(args)).toEqual([...args.slice(0, at), '--filter=blob:none', ...args.slice(at)])
  })

  it.each([
    [['status']],
    [[]],
    [['log', '--', 'clone']],
    [['-C', 'clone']],
    [['--bare', 'clone', GH]],
    [['help', 'clone']],
    [['clone']],
    [['clone', '--depth', '1', GH]],
    [['clone', '--depth=1', GH]],
    [['clone', '--shallow-since=2020-01-01', GH]],
    [['clone', '--filter=tree:0', GH]],
    [['clone', '--no-filter', GH]],
    [['clone', '--bare', GH]],
    [['clone', '--mirror', GH]],
    [['clone', '--reference', '/x', GH]],
    [['clone', '--reference-if-able=/x', GH]],
    [['clone', '--shared', GH]],
    [['clone', '-l', GH]],
    [['clone', '--dept', '1', GH]],
    [['clone', '-qn', GH]],
    [['clone', '/srv/repo.git']],
    [['clone', './github.com:o/r']],
    [['clone', 'file:///srv/repo.git']],
    [['clone', 'https://example.com/o/r.git']],
    [['clone', 'https://github.com.example.net/o/r']],
    [['clone', 'https://example.com/github.com']],
    [['clone', 'ext::ssh github.com git-upload-pack o/r']],
    [['clone', '-u', 'github.com:x', 'https://example.com/r']],
  ])('passes %j through unchanged', async (args) => {
    expect(await received(args)).toEqual(args)
  })

  it('leaves a clone alone when its scp-like name is a local folder', async () => {
    fs.mkdirSync(path.join(root, 'github.com:o'), { recursive: true })
    fs.mkdirSync(path.join(root, 'github.com:o', 'r'))
    expect(await received(['-C', root, 'clone', 'github.com:o/r'])).toEqual(['-C', root, 'clone', 'github.com:o/r'])
  })

  it("passes the real git's exit code, signal and stdin through", async () => {
    const shim = path.join(shims, 'git')
    const env = { PATH: `${shims}:${fake}:/usr/bin:/bin` }
    await expect(run(shim, ['status'], { env: { ...env, FAKE: 'exit' } })).rejects.toMatchObject({ code: 7 })
    await expect(run(shim, ['status'], { env: { ...env, FAKE: 'signal' } })).rejects.toMatchObject({
      signal: 'SIGTERM',
    })
    const child = execFile(shim, ['hash-object', '--stdin'], { env: { ...env, FAKE: 'stdin' } })
    const out = new Promise<string>((resolve) => {
      let text = ''
      child.stdout?.on('data', (chunk: Buffer) => (text += chunk.toString()))
      child.on('close', () => {
        resolve(text)
      })
    })
    child.stdin?.end('piped in\n')
    expect(await out).toBe('piped in\n')
  })

  it('never calls itself or another copy of the shim', async () => {
    expect(await received(['status'], `${shims}:${shims}:${copy}:${fake}`)).toEqual(['status'])
    expect(await received(['clone', GH], `${shims}:${copy}:${fake}`)).toEqual(['clone', '--filter=blob:none', GH])
    await expect(run(path.join(shims, 'git'), ['status'], { env: { PATH: `${shims}:${copy}` } })).rejects.toMatchObject(
      { code: 127 },
    )
  })

  it('puts its folder first on a search path once', () => {
    expect(shimmedPath('/s', '/usr/bin:/s:/bin')).toBe('/s:/usr/bin:/bin')
    expect(shimmedPath('/s', undefined)).toBe('/s')
    expect(shimmedPath('/s', '/usr/bin::.:bin:/bin'), 'no entry the shell reads as the current folder').toBe(
      '/s:/usr/bin:/bin',
    )
    expect(shimmedPath('/s', '')).toBe('/s')
  })
})

describe('a clone through the shim', () => {
  const work = path.join(root, 'work')
  const remote = path.join(work, 'remote.git')
  const clone = path.join(work, 'clone')
  const env = {
    PATH: shimmedPath(shims, process.env.PATH),
    HOME: work,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_AUTHOR_NAME: 'Test',
    GIT_AUTHOR_EMAIL: 'test@example.com',
    GIT_COMMITTER_NAME: 'Test',
    GIT_COMMITTER_EMAIL: 'test@example.com',
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: `url.file://${remote}.insteadOf`,
    GIT_CONFIG_VALUE_0: GH,
  }
  const git = async (...args: string[]) => (await run('git', args, { env, cwd: work })).stdout

  it('is partial, and checkout, log -p and blame fetch what they need', async () => {
    const source = path.join(work, 'source')
    fs.mkdirSync(source, { recursive: true })
    await git('init', '-q', source)
    for (const version of ['one', 'two', 'three']) {
      fs.writeFileSync(path.join(source, 'notes.txt'), `version ${version}\n`)
      await git('-C', source, 'add', 'notes.txt')
      await git('-C', source, 'commit', '-qm', version)
    }
    await git('clone', '-q', '--bare', source, remote)
    await git('-C', remote, 'config', 'uploadpack.allowFilter', 'true')
    await git('clone', '-q', GH, clone)
    expect((await git('-C', clone, 'config', 'remote.origin.partialclonefilter')).trim()).toBe('blob:none')
    const missing = (await git('-C', clone, 'rev-list', '--all', '--objects', '--missing=print')).match(/^\?/gm)
    expect(missing).toHaveLength(2)
    await git('-C', clone, 'checkout', '-q', 'HEAD~2')
    expect(fs.readFileSync(path.join(clone, 'notes.txt'), 'utf8')).toBe('version one\n')
    await git('-C', clone, 'checkout', '-q', '-')
    expect(await git('-C', clone, 'log', '-p')).toContain('+version two')
    expect(await git('-C', clone, 'blame', 'notes.txt')).toContain('version three')
  })
})
