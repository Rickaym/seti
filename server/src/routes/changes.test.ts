import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import type { AgentChanges, ChangedFile, FileChange } from '@seti/shared'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createApp } from '../app.js'
import { SETI_HOME } from '../config.js'
import { tasks } from '../db.js'
import { sandboxPolicy } from '../store/sandbox.js'
import { userApi } from '../test-api.js'
import { EA_AUTH, USER_AUTH } from '../test-auth.js'

const scratch = fs.mkdtempSync(path.join(path.dirname(SETI_HOME), 'changes-'))
const work = path.join(scratch, 'work')
const api = path.join(work, 'api')
const web = path.join(work, 'web')
const solo = path.join(scratch, 'solo')

afterAll(() => {
  fs.rmSync(scratch, { recursive: true, force: true })
})

const GIT_ENV = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' }

function git(cwd: string, ...args: string[]): string {
  // eslint-disable-next-line sonarjs/no-os-command-from-path -- tests use the git on PATH like the server
  return execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@t.invalid', ...args], {
    cwd,
    env: GIT_ENV,
    stdio: 'pipe',
  }).toString()
}

const write = (file: string, text: string | Buffer) => {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, text)
}

const numbered = (count: number, word: string) =>
  Array.from({ length: count }, (_, i) => `${word} ${String(i + 1)}\n`).join('')

/** A bare origin with a first commit on main, and a clone of it at `dir`. */
function cloneOf(dir: string, files: Record<string, string | Buffer>) {
  const seed = path.join(scratch, 'remotes', `${path.basename(dir)}-seed`)
  const origin = path.join(scratch, 'remotes', `${path.basename(dir)}.git`)
  git(scratch, 'init', '-q', '--initial-branch=main', seed)
  for (const [file, text] of Object.entries(files)) {
    write(path.join(seed, file), text)
  }
  git(seed, 'add', '-A')
  git(seed, 'commit', '-q', '-m', 'first')
  git(scratch, 'clone', '-q', '--bare', seed, origin)
  git(scratch, 'clone', '-q', origin, dir)
}

const app = createApp()
const { sendRaw } = userApi(app, { headers: {} })
const BASE = { host: '127.0.0.1:3006', origin: 'http://127.0.0.1:3006' }
const USER = { ...BASE, ...USER_AUTH }
const EA = { ...BASE, ...EA_AUTH }

const TASK = 'changes-task'
const SOLO = 'changes-solo'
const q = (params: Record<string, string>) => new URLSearchParams(params).toString()

async function data<T>(res: Response): Promise<T> {
  expect(res.status, await res.clone().text()).toBe(200)
  return ((await res.json()) as { data: T }).data
}

const list = async (params: Record<string, string> = {}, task = TASK) =>
  data<AgentChanges>(await sendRaw('GET', `/tasks/${task}/changes?${q(params)}`, undefined, USER))
const diff = async (params: Record<string, string>, headers = USER) =>
  sendRaw('GET', `/tasks/${TASK}/changes/file?${q({ clone: 'cwd:api', ...params })}`, undefined, headers)

const byPath = (files: readonly ChangedFile[]) => Object.fromEntries(files.map((file) => [file.path, file]))

beforeAll(async () => {
  cloneOf(api, {
    'src/orders.ts': numbered(20, 'order'),
    'src/old-name.ts': numbered(5, 'moved'),
    'src/gone.ts': numbered(3, 'gone'),
    'logo.png': Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 3]),
    'big.txt': 'small\n',
    '.env': 'TOKEN=old\n',
  })
  git(api, 'switch', '-q', '-c', 'feat/cursor')
  write(path.join(api, 'src/orders.ts'), numbered(20, 'order').replace('order 3\n', 'cursor 3\ncursor 3b\n'))
  git(api, 'commit', '-q', '-am', 'cursor')
  git(api, 'mv', 'src/old-name.ts', 'src/new-name.ts')
  fs.rmSync(path.join(api, 'src/gone.ts'))
  write(path.join(api, 'test/orders.test.ts'), 'import { it } from "vitest"\nit("lists")\n')
  write(path.join(api, 'logo.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 9, 9, 9]))
  write(path.join(api, 'big.txt'), numbered(4000, 'line'))
  write(path.join(api, '.env'), 'TOKEN=new\n')
  write(path.join(api, 'secret/key.txt'), 'hidden\n')
  cloneOf(web, { 'index.html': '<p>hi</p>\n' })
  write(path.join(work, 'notes.md'), '# not a repository\n')
  cloneOf(solo, { 'a.txt': 'a\n' })
  await tasks.insert({ id: TASK, title: 'Changes', repo_id: null, cwd: work, worktree: false, pr_urls: [] })
  await tasks.insert({ id: SOLO, title: 'Solo', repo_id: null, cwd: solo, worktree: false, pr_urls: [] })
  const policy = await sandboxPolicy.get()
  await sandboxPolicy.save({ ...policy, hidden_paths: [path.join(api, 'secret')] })
})

describe('the changes list', () => {
  it('offers each clone in the working folder, the first chosen, against the default branch', async () => {
    const found = await list()
    expect(found.clones.map(({ id, label }) => [id, label])).toEqual([
      ['cwd:api', 'api'],
      ['cwd:web', 'web'],
    ])
    expect(found.changes?.clone).toBe('cwd:api')
    expect(found.changes?.branch).toBe('feat/cursor')
    expect(found.changes?.base).toBe('origin/main')
    expect(found.changes?.bases).toEqual(['origin/main', 'feat/cursor', 'main'])
  })

  it('lists changed, added, deleted, renamed and binary files with their counts', async () => {
    const changes = (await list()).changes
    const files = byPath(changes?.files ?? [])
    expect(files['src/orders.ts']).toMatchObject({ status: 'modified', added: 2, removed: 1 })
    expect(files['test/orders.test.ts']).toMatchObject({ status: 'added', added: 2, removed: 0 })
    expect(files['src/gone.ts']).toMatchObject({ status: 'deleted', added: 0, removed: 3 })
    expect(files['src/new-name.ts']).toMatchObject({ status: 'renamed', old_path: 'src/old-name.ts' })
    expect(files['logo.png']).toMatchObject({ status: 'modified', added: null, removed: null })
    expect(files['.env']).toMatchObject({ status: 'modified', added: 1, removed: 1 })
    expect(files['secret/key.txt']).toBeUndefined()
    expect(changes?.truncated).toBe(false)
  })

  it('compares against another branch the clone has, and refuses one it lacks', async () => {
    const own = (await list({ base: 'feat/cursor' })).changes
    expect(byPath(own?.files ?? [])['src/orders.ts']).toBeUndefined()
    const res = await sendRaw('GET', `/tasks/${TASK}/changes?${q({ base: '--output=/tmp/x' })}`, undefined, USER)
    expect(res.status).toBe(400)
  })

  it('reads a clean clone chosen by id, and refuses an id it does not offer', async () => {
    const clean = (await list({ clone: 'cwd:web' })).changes
    expect(clean).toMatchObject({ clone: 'cwd:web', base: 'origin/main', files: [], added: 0, removed: 0 })
    const res = await sendRaw('GET', `/tasks/${TASK}/changes?${q({ clone: 'cwd:../x' })}`, undefined, USER)
    expect(res.status).toBe(404)
  })

  it('takes a working folder that is itself a repository as the one clone', async () => {
    const found = await list({}, SOLO)
    expect(found.clones.map(({ id }) => id)).toEqual(['cwd'])
    expect(found.changes?.files).toEqual([])
  })
})

describe('one file diff', () => {
  it('shows numbered hunks of a changed file', async () => {
    const change = await data<FileChange>(await diff({ path: 'src/orders.ts' }))
    expect(change).toMatchObject({ status: 'modified', binary: false, too_large: false })
    const [hunk] = change.hunks
    expect(hunk?.header).toBe('@@ -1,6 +1,7 @@')
    expect(hunk?.lines.filter((line) => line.kind !== 'same')).toEqual([
      { kind: 'del', old: 3, new: null, text: 'order 3' },
      { kind: 'add', old: null, new: 3, text: 'cursor 3' },
      { kind: 'add', old: null, new: 4, text: 'cursor 3b' },
    ])
  })

  it('shows a new file git does not track as added lines', async () => {
    const change = await data<FileChange>(await diff({ path: 'test/orders.test.ts' }))
    expect(change.status).toBe('added')
    expect(change.hunks[0]?.lines.map((line) => [line.new, line.text])).toEqual([
      [1, 'import { it } from "vitest"'],
      [2, 'it("lists")'],
    ])
  })

  it('shows deleted and renamed files, binary files without lines and big diffs as too large', async () => {
    const gone = await data<FileChange>(await diff({ path: 'src/gone.ts' }))
    expect(gone.status).toBe('deleted')
    expect(gone.hunks[0]?.lines.every((line) => line.kind === 'del')).toBe(true)
    const moved = await data<FileChange>(await diff({ path: 'src/new-name.ts', old_path: 'src/old-name.ts' }))
    expect(moved).toMatchObject({ status: 'renamed', hunks: [] })
    const logo = await data<FileChange>(await diff({ path: 'logo.png' }))
    expect(logo).toMatchObject({ binary: true, hunks: [] })
    const big = await data<FileChange>(await diff({ path: 'big.txt' }))
    expect(big).toMatchObject({ too_large: true, hunks: [] })
  })

  it('refuses hidden paths, paths outside the clone, and env files to the EA', async () => {
    expect((await diff({ path: 'secret/key.txt' })).status).toBe(403)
    expect((await diff({ path: '../web/index.html' })).status).toBe(403)
    expect((await diff({ path: '.env' }, EA)).status).toBe(403)
    const own = await data<FileChange>(await diff({ path: '.env' }))
    expect(own.hunks[0]?.lines.map((line) => line.text)).toEqual(['TOKEN=old', 'TOKEN=new'])
  })
})
