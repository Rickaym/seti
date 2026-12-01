import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { AuditEvent, AuditPage, Task } from '@seti/shared'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { asAgent } from './access.js'
import { createApp } from './app.js'
import { claudeRules } from './approval-ceiling.js'
import { SCRATCH_ROOT, SETI_HOME } from './config.js'
import { tasks } from './db.js'
import { probeDirsFor } from './runtimes/claude/probe-launch.js'
import { setupKey } from './session-spec.js'
import { addTaskFolder, removeTaskFolder } from './task-folders.js'
import { taskFolderContext } from './task-location.js'
import { EA_AUTH, USER_AUTH } from './test-auth.js'

const app = createApp()
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'seti-task-folders-')))
const work = path.join(root, 'work')
const hiring = path.join(root, 'hiring')
const notes = path.join(root, 'notes')

interface Reply<T> {
  status: number
  body: { data: T; error?: { detail: string } }
}

async function send<T = Task>(
  method: 'POST' | 'DELETE' | 'GET',
  url: string,
  body?: unknown,
  auth: Record<string, string> = USER_AUTH,
): Promise<Reply<T>> {
  const res = await app.request(`/api${url}`, {
    method,
    headers: { host: 'localhost', ...auth, 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  const text = await res.text()
  return { status: res.status, body: (text === '' ? {} : JSON.parse(text)) as Reply<T>['body'] }
}

const add = async (id: string, body: unknown, auth?: Record<string, string>) =>
  send('POST', `/tasks/${id}/folders`, body, auth)
const remove = async (id: string, dir: string, auth?: Record<string, string>) =>
  send('DELETE', `/tasks/${id}/folders?path=${encodeURIComponent(dir)}`, undefined, auth)

async function latestAudit(kind: string): Promise<AuditEvent | undefined> {
  return (await send<AuditPage>('GET', `/audit?kind=${kind}&limit=1`)).body.data.events[0]
}

async function newTask(id: string): Promise<Task> {
  await tasks.insert({ id, title: `Brody ${id}`, repo_id: null, cwd: work, worktree: false, pr_urls: [] })
  const task = await tasks.get(id)
  if (task === undefined) {
    throw new Error('no task')
  }
  return task
}

const current = async (id: string) => {
  const task = await tasks.get(id)
  if (task === undefined) {
    throw new Error('Task is gone')
  }
  return task
}

beforeAll(() => {
  for (const dir of [work, hiring, notes, path.join(root, '.hidden'), SCRATCH_ROOT]) {
    fs.mkdirSync(dir, { recursive: true })
  }
})

afterAll(() => {
  fs.rmSync(root, { recursive: true, force: true })
})

describe("an agent's folders", () => {
  it('gives an agent a folder read only by default, audited, and takes it off again', async () => {
    const task = await newTask('folders-read')
    const before = await setupKey(task)
    const added = await add(task.id, { path: `${hiring}/` })
    expect(added.status).toBe(200)
    expect(added.body.data).toMatchObject({ read_dirs: [hiring], dirs: [] })
    expect((await latestAudit('task.dir_added'))?.detail).toMatchObject({ dir: hiring, read_only: true })
    const now = await current(task.id)
    expect(await setupKey(now)).not.toBe(before)
    expect((await claudeRules(now)).deny).toContain(`Edit(/${hiring}/**)`)
    expect(await probeDirsFor(work)).toEqual([hiring])
    expect(await taskFolderContext(task.id)).toContain(`You can read but not change ${hiring}.`)

    const removed = await remove(task.id, hiring)
    expect(removed.status).toBe(200)
    expect(removed.body.data.read_dirs).toEqual([])
    expect((await latestAudit('task.dir_removed'))?.detail).toMatchObject({ dir: hiring, read_only: true })
    expect((await remove(task.id, hiring)).status).toBe(404)
    expect((await remove(task.id, work)).status).toBe(409)
  })

  it('gives a folder to edit when Read only is off', async () => {
    const task = await newTask('folders-edit')
    const added = await add(task.id, { path: notes, read_only: false })
    expect(added.body.data).toMatchObject({ dirs: [notes], read_dirs: [] })
    expect((await latestAudit('task.dir_added'))?.detail).toMatchObject({ dir: notes, read_only: false })
  })

  it('refuses folders no sandbox may show, and ones the agent already has', async () => {
    const task = await newTask('folders-refused')
    const refusal = async (dir: string) => {
      const reply = await add(task.id, { path: dir })
      return { status: reply.status, detail: reply.body.error?.detail ?? '' }
    }
    expect(await refusal('relative/path')).toEqual({ status: 400, detail: 'Give an absolute path, or one under ~/' })
    expect(await refusal(path.join(root, 'missing'))).toMatchObject({ status: 400 })
    expect(await refusal(path.join(root, '.hidden'))).toMatchObject({ status: 400 })
    expect(await refusal('~')).toEqual({ status: 400, detail: `${os.homedir()} holds your home directory` })
    expect(await refusal('/')).toMatchObject({ status: 400 })
    expect(await refusal(SETI_HOME)).toEqual({ status: 400, detail: `${SETI_HOME} is part of Seti's own data` })
    expect(await refusal(SCRATCH_ROOT)).toMatchObject({ status: 400 })
    expect(await refusal(work)).toMatchObject({ status: 409 })
    fs.mkdirSync(path.join(work, 'inner'), { recursive: true })
    expect(await refusal(path.join(work, 'inner'))).toMatchObject({ status: 409 })
    expect((await current(task.id)).read_dirs).toEqual([])
  })

  it('refuses the EA and agents, which only the user may give folders', async () => {
    const task = await newTask('folders-delegates')
    expect((await add(task.id, { path: hiring }, EA_AUTH)).status).toBe(403)
    const agent = { ...(await newTask('folders-agent')), seti_control: 'full' as const }
    await expect(
      asAgent(agent, async () => addTaskFolder(task, { path: hiring, read_only: true })),
    ).rejects.toMatchObject({ status: 403 })
    expect((await current(task.id)).read_dirs).toEqual([])

    expect((await add(task.id, { path: hiring })).status).toBe(200)
    expect((await remove(task.id, hiring, EA_AUTH)).status).toBe(403)
    await expect(asAgent(agent, async () => removeTaskFolder(task, hiring))).rejects.toMatchObject({ status: 403 })
    expect((await current(task.id)).read_dirs).toEqual([hiring])
  })
})
