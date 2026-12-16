import fs from 'node:fs'
import path from 'node:path'
import type { Options } from '@anthropic-ai/claude-agent-sdk'
import type * as Sdk from '@anthropic-ai/claude-agent-sdk'
import { FILE_PINS_MAX, type FilePin, type FilePins } from '@seti/shared'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { createApp } from '../app.js'
import { SETI_HOME } from '../config.js'
import { tasks } from '../db.js'
import { setiToolNamed } from '../seti-tools/catalog.js'
import { callSetiTool } from '../seti-tools/server.js'
import { auditEvents } from '../store/audit.js'
import { sandboxPolicy } from '../store/sandbox.js'
import { userApi } from '../test-api.js'
import { EA_AUTH, USER_AUTH } from '../test-auth.js'

vi.mock('@anthropic-ai/claude-agent-sdk', async (importOriginal) => ({
  ...(await importOriginal<typeof Sdk>()),
  query: (_params: { prompt: unknown; options?: Options }) => {
    const session = (async function* () {
      await Promise.resolve()
      yield* []
    })()
    return Object.assign(session, { close: () => undefined })
  },
}))

const scratch = fs.mkdtempSync(path.join(path.dirname(SETI_HOME), 'file-pins-'))
const cwd = path.join(scratch, 'agent')
const otherCwd = path.join(scratch, 'other')

afterAll(() => {
  fs.rmSync(scratch, { recursive: true, force: true })
})

const app = createApp()
const { sendRaw } = userApi(app, { headers: {} })
const BASE = { host: '127.0.0.1:3006', origin: 'http://127.0.0.1:3006' }
const USER = { ...BASE, ...USER_AUTH }
const EA = { ...BASE, ...EA_AUTH }

const TASK = 'pins-task'
const OTHER = 'pins-other'

const write = (file: string, text: string) => {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, text)
}

async function data<T>(res: Response): Promise<T> {
  expect(res.status, await res.clone().text()).toBe(200)
  return ((await res.json()) as { data: T }).data
}

const detail = async (res: Response) => ((await res.json()) as { error: { detail: string } }).error.detail

const pin = async (rel: string, headers = USER, task = TASK) =>
  sendRaw('POST', `/tasks/${task}/file-pins`, { root: 'cwd', path: rel }, headers)
const list = async (task = TASK) => data<FilePins>(await sendRaw('GET', `/tasks/${task}/file-pins`, undefined, USER))
const unpin = async (id: number, headers = USER) =>
  sendRaw('DELETE', `/tasks/${TASK}/file-pins/${String(id)}`, undefined, headers)

async function unpinAll(): Promise<void> {
  for (const entry of (await list()).pins) {
    await data(await unpin(entry.id))
  }
}

beforeAll(async () => {
  write(path.join(cwd, 'report.md'), '# Report\n')
  write(path.join(cwd, 'docs', 'runbook.md'), '# Runbook\n')
  write(path.join(cwd, 'secret', 'key.txt'), 'hidden\n')
  for (let n = 0; n <= FILE_PINS_MAX; n++) {
    write(path.join(cwd, 'many', `${String(n)}.txt`), `${String(n)}\n`)
  }
  write(path.join(otherCwd, 'plan.md'), '# Plan\n')
  for (const [id, dir] of [
    [TASK, cwd],
    [OTHER, otherCwd],
  ] as const) {
    await tasks.insert({ id, title: id, repo_id: null, cwd: dir, worktree: false, pr_urls: [], seti_control: 'full' })
  }
  const policy = await sandboxPolicy.get()
  await sandboxPolicy.save({ ...policy, hidden_paths: [path.join(cwd, 'secret')] })
})

describe('pinning files', () => {
  it('keeps pins in the order they were made, once each, and audits them', async () => {
    const report = await data<FilePin>(await pin('report.md'))
    const runbook = await data<FilePin>(await pin('./docs//runbook.md'))
    expect(runbook).toMatchObject({ path: 'docs/runbook.md', folder: 'docs', name: 'runbook.md', missing: false })
    expect((await data<FilePin>(await pin('report.md'))).id).toBe(report.id)
    const pins = await list()
    expect(pins.max).toBe(FILE_PINS_MAX)
    expect(pins.pins.map((entry) => [entry.root_label, entry.path, entry.changed])).toEqual([
      ['agent', 'report.md', false],
      ['agent', 'docs/runbook.md', false],
    ])
    expect(await auditEvents.latest('task.file_pinned')).toMatchObject({
      actor: 'user',
      subject_id: TASK,
      summary: `Pinned docs/runbook.md in agent of task "${TASK}"`,
      detail: { root: 'cwd', path: 'docs/runbook.md' },
    })
    await unpinAll()
  })

  it('takes only files the Files view shows', async () => {
    expect((await pin('docs')).status).toBe(400)
    expect((await pin('/etc/passwd')).status).toBe(400)
    expect((await pin('../other/plan.md')).status).toBe(403)
    expect((await pin('secret/key.txt')).status).toBe(403)
    expect((await pin('gone.md')).status).toBe(404)
    const wrongRoot = await sendRaw('POST', `/tasks/${TASK}/file-pins`, { root: 'nope', path: 'report.md' }, USER)
    expect(wrongRoot.status).toBe(404)
    expect((await list()).pins).toEqual([])
  })

  it(`stops at ${String(FILE_PINS_MAX)} with a plain reason`, async () => {
    for (let n = 0; n < FILE_PINS_MAX; n++) {
      await data(await pin(`many/${String(n)}.txt`))
    }
    const full = await pin(`many/${String(FILE_PINS_MAX)}.txt`)
    expect(full.status).toBe(409)
    expect(await detail(full)).toContain('unpin one first')
    expect((await list()).pins).toHaveLength(FILE_PINS_MAX)
    await unpinAll()
  })

  it('shows a file that disappeared as missing until it is unpinned', async () => {
    const file = path.join(cwd, 'draft.md')
    write(file, 'draft\n')
    const made = await data<FilePin>(await pin('draft.md'))
    fs.rmSync(file)
    expect((await list()).pins).toEqual([expect.objectContaining({ id: made.id, missing: true, mtime: null })])
    await data(await unpin(made.id))
    expect(await auditEvents.latest('task.file_unpinned')).toMatchObject({
      subject_id: TASK,
      summary: `Unpinned draft.md in agent of task "${TASK}"`,
    })
    expect((await list()).pins).toEqual([])
    expect((await unpin(made.id)).status).toBe(404)
  })

  it('marks a pinned file that changed since it was last opened', async () => {
    const made = await data<FilePin>(await pin('report.md'))
    const later = new Date(Date.now() + 60_000)
    fs.utimesSync(path.join(cwd, 'report.md'), later, later)
    expect((await list()).pins[0]?.changed).toBe(true)
    const seen = async () => data(await sendRaw('POST', `/tasks/${TASK}/file-pins/${String(made.id)}/seen`, {}, USER))
    expect(await seen()).toEqual({ seen: true })
    const earlier = new Date(Date.now() - 60_000)
    fs.utimesSync(path.join(cwd, 'report.md'), earlier, earlier)
    expect((await list()).pins[0]?.changed).toBe(false)
    await unpinAll()
    expect(await seen()).toEqual({ seen: false })
  })
})

describe('pins by the EA and agents', () => {
  it('lets the EA pin and unpin, audited as the EA', async () => {
    const made = await data<FilePin>(await pin('report.md', EA))
    expect(await auditEvents.latest('task.file_pinned')).toMatchObject({ detail: { via: 'ea' } })
    await data(await unpin(made.id, EA))
  })

  it('lets an agent pin and list its own files, never another agent', async () => {
    const tool = setiToolNamed('pin_agent')
    const own = await callSetiTool(tool, TASK, { task: TASK, pinned: true, file: 'docs/runbook.md' })
    expect(own.content[0]?.text).toContain('docs/runbook.md')
    expect(await auditEvents.latest('task.file_pinned')).toMatchObject({ actor: 'agent', subject_id: TASK })
    const listed = await callSetiTool(setiToolNamed('get_task'), TASK, { task: TASK, files: true })
    expect(listed.content[0]?.text).toContain('"pinned": [')
    const other = await callSetiTool(tool, TASK, { task: OTHER, pinned: true, file: path.join(otherCwd, 'plan.md') })
    expect(other).toMatchObject({ isError: true })
    expect(other.content[0]?.text).toContain("never another agent's")
    expect((await list(OTHER)).pins).toEqual([])
    const gone = await callSetiTool(tool, TASK, { task: TASK, pinned: false, file: path.join(cwd, 'docs/runbook.md') })
    expect(gone.isError).toBeUndefined()
    expect((await list()).pins).toEqual([])
  })
})
