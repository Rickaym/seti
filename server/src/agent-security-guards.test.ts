import { randomUUID } from 'node:crypto'
import type { Task } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { asAgent } from './access.js'
import { setAccessDefault, setTaskAccess } from './agent-access.js'
import { createApp } from './app.js'
import { setBypass } from './bypass.js'
import { allowRefusedHost, answerChangeRequest } from './change-requests.js'
import { sql, tasks } from './db.js'
import { saveSandboxPolicy } from './sandbox-policy.js'
import { sandboxPolicy } from './store/sandbox.js'
import { allowTaskHost, removeTaskHost } from './task-hosts.js'
import { dropTaskHomeAccess, setTaskSandbox, setTaskSetiControl } from './tasks.js'
import { EA_AUTH } from './test-auth.js'

/** An app with one extra route that runs `probe` as whoever calls it, here the EA. */
const app = createApp()
let probe: () => Promise<unknown> = async () => Promise.resolve()
app.post('/guard-probe', async (c) => {
  await probe()
  return c.json({ data: null })
})

/** Runs `fn` inside a request the EA made with its own token, as a route would call it. */
async function asEa(fn: () => Promise<unknown>): Promise<{ status: number; error: string | undefined }> {
  probe = fn
  const res = await app.request('/guard-probe', {
    method: 'POST',
    headers: { host: 'localhost', 'content-type': 'application/json', ...EA_AUTH },
    body: '{}',
  })
  const body = (await res.json()) as { error?: { detail?: string } }
  return { status: res.status, error: body.error?.detail }
}

async function newTask(): Promise<Task> {
  const id = randomUUID()
  await tasks.insert({
    id,
    title: `Guarded ${id.slice(0, 8)}`,
    repo_id: null,
    cwd: '/tmp',
    worktree: false,
    pr_urls: [],
  })
  await tasks.setSandbox(id, true)
  const task = await tasks.get(id)
  if (!task) {
    throw new Error('task was not stored')
  }
  return task
}

const auditedFor = async (id: string) =>
  (await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM audit_event WHERE subject_id = ${id}`)[0]?.n

/** Each security setting of one agent with the change its setter would make and the EA's refusal. */
const SETTERS: readonly [string, (task: Task) => Promise<unknown>][] = [
  ["change an agent's sandbox", async (task) => setTaskSandbox(task, false)],
  ["change an agent's home folders", async (task) => dropTaskHomeAccess(task)],
  ["change an agent's Seti control", async (task) => setTaskSetiControl(task, 'full')],
  ["change an agent's network allowlist", async (task) => allowTaskHost(task, 'widened.example')],
  ["change an agent's network allowlist", async (task) => removeTaskHost(task, 'widened.example')],
  ['turn Bypass on or off', async (task) => setBypass(task, 2)],
  [
    'choose ssh hosts, network hosts or AWS for agents',
    async (task) => setTaskAccess(task, { kind: 'aws', id: 'aws', enabled: true }),
  ],
  ['answer change requests', async (task) => answerChangeRequest(task, randomUUID(), { decision: 'allow' })],
  [
    "allow a host an agent's sandbox refused",
    async (task) => allowRefusedHost(task, { host: 'widened.example', scope: 'agent' }),
  ],
]

describe("an agent's security settings", () => {
  it.each(SETTERS)('refuse the EA and agents in the function: %s', async (what, set) => {
    const task = await newTask()
    expect(await asEa(async () => set(task))).toEqual({
      status: 403,
      error: `The EA cannot ${what}; the user does that in Seti`,
    })
    await expect(asAgent(task, async () => set(task))).rejects.toThrow(/^Agents cannot /)
    expect(await tasks.get(task.id)).toEqual(task)
    expect(await auditedFor(task.id)).toBe(0)
  })

  it('refuse the EA and agents the sandbox policy and SSH or AWS for every agent', async () => {
    const before = await sandboxPolicy.get()
    const widened = { ...before, allowed_domains: [...before.allowed_domains, 'widened.example'] }
    expect((await asEa(async () => saveSandboxPolicy(widened))).error).toBe(
      'The EA cannot change the sandbox; the user does that in Seti',
    )
    expect((await asEa(async () => setAccessDefault('aws', 'aws', true))).error).toBe(
      'The EA cannot choose ssh hosts, network hosts or AWS for agents; the user does that in Seti',
    )
    const agent = { id: randomUUID(), title: 'Guarded agent', seti_control: 'full' as const }
    await expect(asAgent(agent, async () => saveSandboxPolicy(widened))).rejects.toThrow(
      'Agents cannot change the sandbox',
    )
    expect(await sandboxPolicy.get()).toEqual(before)
  })

  it('stay the user to change, audited as the user', async () => {
    const task = await newTask()
    await setTaskSandbox(task, false)
    await setTaskSetiControl(task, 'full')
    await allowTaskHost(task, 'widened.example')
    expect(await tasks.get(task.id)).toMatchObject({ sandbox: false, seti_control: 'full' })
    const actors = await sql<{ actor: string }[]>`SELECT actor FROM audit_event WHERE subject_id = ${task.id}`
    expect(actors.map((row) => row.actor)).toEqual(['user', 'user', 'user'])
  })
})
