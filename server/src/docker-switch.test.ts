import { randomUUID } from 'node:crypto'
import { auditQuery, type Task } from '@seti/shared'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { asAgent } from './access.js'
import { createApp } from './app.js'
import { tasks } from './db.js'
import { proposedChange } from './seti-commands/propose.js'
import { auditEvents } from './store/audit.js'
import { updateTask } from './task-actions.js'
import { EA_AUTH, USER_AUTH } from './test-auth.js'

const app = createApp()
let saved: string | undefined

beforeAll(() => {
  saved = process.env.DOCKER_HOST
  process.env.DOCKER_HOST = `unix:///nonexistent/seti-test-${randomUUID()}.sock`
})

afterAll(() => {
  if (saved === undefined) {
    delete process.env.DOCKER_HOST
  } else {
    process.env.DOCKER_HOST = saved
  }
})

async function newTask(): Promise<Task> {
  const id = randomUUID()
  await tasks.insert({
    id,
    title: `Docker ${id.slice(0, 8)}`,
    repo_id: null,
    cwd: '/tmp',
    worktree: false,
    pr_urls: [],
  })
  const task = await tasks.get(id)
  if (!task) {
    throw new Error('task was not stored')
  }
  return task
}

const patch = async (id: string, body: unknown, auth: Record<string, string>) =>
  app.request(`/api/tasks/${id}`, {
    method: 'PATCH',
    headers: { host: 'localhost', ...auth, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })

describe('the Docker switch', () => {
  it('starts off, and only the user turns it on, audited', async () => {
    const task = await newTask()
    expect(task.docker).toBe(false)
    expect((await patch(task.id, { docker: true }, USER_AUTH)).status).toBe(200)
    expect((await tasks.get(task.id))?.docker).toBe(true)
    const [event] = (await auditEvents.page(auditQuery.parse({ kind: 'task.access_changed', limit: 1 }))).events
    expect(event?.summary).toBe(`Turned Docker on for task "${task.title}"`)
  })

  it('refuses the EA and agents, on or off', async () => {
    const task = await newTask()
    const ea = await patch(task.id, { docker: true }, EA_AUTH)
    expect(ea.status).toBe(403)
    await expect(asAgent(task, async () => updateTask(task.id, { docker: true }))).rejects.toThrow(
      "Agents cannot turn an agent's Docker on or off",
    )
    expect((await tasks.get(task.id))?.docker).toBe(false)
  })

  it('lets an agent propose it for itself, which the user then allows', async () => {
    const task = await newTask()
    const change = await asAgent(task, async () => proposedChange(task, '/seti:access docker on'))
    expect(change).toEqual({
      kind: 'command',
      line: '/seti:access docker on',
      description: "Turn Docker on for this agent: containers through Seti's guarded socket",
    })
  })

  it('turns off with what the agent made removed, and its access says why it may not apply', async () => {
    const task = await newTask()
    await patch(task.id, { docker: true }, USER_AUTH)
    expect((await patch(task.id, { docker: false }, USER_AUTH)).status).toBe(200)
    const [event] = (await auditEvents.page(auditQuery.parse({ kind: 'task.access_changed', limit: 1 }))).events
    expect(event?.summary).toBe(`Turned Docker off for task "${task.title}"; nothing to remove`)
    const view = await app.request(`/api/tasks/${task.id}/access`, { headers: { host: 'localhost', ...USER_AUTH } })
    const body = (await view.json()) as { data: { docker: unknown } }
    expect(body.data.docker).toEqual({
      on: false,
      unavailable: expect.stringMatching(/^(no_daemon|unsandboxed)$/) as unknown,
    })
  })
})
