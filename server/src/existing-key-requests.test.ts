import { randomUUID } from 'node:crypto'
import type * as Sdk from '@anthropic-ai/claude-agent-sdk'
import { auditQuery, type ChangeRequest, type Task } from '@seti/shared'
import { describe, expect, it, vi } from 'vitest'
import { asAgent } from './access.js'
import { createApp } from './app.js'
import { answerChangeRequest } from './change-requests.js'
import { connectionValue } from './connection-values.js'
import { messages, sql, tasks } from './db.js'
import { REQUEST_TOOLS } from './seti-tools/requests.js'
import { callSetiTool } from './seti-tools/server.js'
import { auditEvents } from './store/audit.js'
import { connectionRows } from './store/connections.js'
import { profiles } from './store/credentials.js'
import { EA_AUTH, USER_AUTH } from './test-auth.js'

vi.mock('@anthropic-ai/claude-agent-sdk', async (importOriginal) => {
  const { FakeSdk, fakeResult } = await import('./fake-sdk.js')
  const fake = new FakeSdk(function* () {
    yield fakeResult()
  })
  return { ...(await importOriginal<typeof Sdk>()), query: fake.query }
})
vi.mock('./live-connections.js', () => ({ connectionsNow: async () => Promise.resolve(false) }))

const app = createApp()
const [requestChange] = REQUEST_TOOLS

/** A sandboxed agent on a credential of its own, so a connection it asks for is new to it. */
async function newAgent(level: 'self' | 'full' = 'self'): Promise<Task> {
  const id = randomUUID()
  const fields = { title: `Asker ${id.slice(0, 8)}`, repo_id: null, cwd: '/tmp', worktree: false, pr_urls: [] }
  await tasks.insert({ id, ...fields, seti_control: level, sandbox: true })
  const own = await profiles.create(`Own ${id.slice(0, 8)}`)
  await sql`UPDATE task SET profile_id = ${own.id} WHERE id = ${id}`
  const task = await tasks.get(id)
  if (!task) {
    throw new Error('task was not stored')
  }
  return task
}

async function ask(caller: Task, change: object): Promise<ChangeRequest> {
  if (requestChange === undefined) {
    throw new Error('no request_change tool')
  }
  const result = await callSetiTool(requestChange, caller.id, { change, reason: 'The login posts the password.' })
  return (JSON.parse(result.content.map((block) => block.text).join('')) as { request: ChangeRequest }).request
}

const answer = async (task: Task, id: string, body: object, auth: Record<string, string> = USER_AUTH) =>
  app.request(`/api/tasks/${task.id}/change-requests/${id}`, {
    method: 'POST',
    headers: { host: 'localhost', ...auth, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })

const lastUpdate = async (taskId: string) =>
  (await messages.page(taskId, 20)).messages
    .flatMap((row) => (row.kind === 'input' && row.payload.source === 'seti' ? [row.payload] : []))
    .at(-1)

/** A connection for the variable that holds `value`, made by the user's Allow for one agent. */
async function heldConnection(env: string, hosts: string[], value: string) {
  const owner = await newAgent()
  const first = await ask(owner, { kind: 'api_key', env, hosts })
  expect((await answer(owner, first.id, { decision: 'allow', value })).status).toBe(200)
  const row = (await connectionRows.list()).find((entry) => entry.env === env)
  if (row === undefined) {
    throw new Error('no connection was added')
  }
  return row
}

describe('a request for a connection that already holds its value', () => {
  it('lets the agent use it on Allow without a value, keeping the value and telling the agent', async () => {
    const before = `held-${randomUUID()}`
    const held = await heldConnection('HELD_LOGIN', ['app.held.example.com'], before)
    const caller = await newAgent()
    const request = await ask(caller, {
      kind: 'api_key',
      env: 'HELD_LOGIN',
      hosts: ['app.held.example.com'],
      body: true,
    })
    expect(request.existing).toEqual({
      name: held.name,
      hosts: ['app.held.example.com'],
      replaceable: true,
      others: null,
    })
    expect((await answer(caller, request.id, { decision: 'allow' })).status).toBe(200)
    expect((await connectionRows.profilesOf(held.id)).map((profile) => profile.id)).toContain(caller.profile_id)
    expect(await connectionValue(held)).toBe(before)
    expect((await connectionRows.list()).find((row) => row.id === held.id)?.body).toBe(true)
    const update = await lastUpdate(caller.id)
    expect(update?.title).toBe(`The user let you use the connection ${held.name}`)
    expect(update?.body).toContain("a placeholder that Seti's proxy swaps for the key on its hosts.")
  })

  it('replaces the value on Replace value and allows in one step, auditing no value', async () => {
    const held = await heldConnection('SWAP_LOGIN', ['app.swap.example.com'], `old-${randomUUID()}`)
    const caller = await newAgent()
    const request = await ask(caller, { kind: 'api_key', env: 'SWAP_LOGIN', hosts: ['app.swap.example.com'] })
    const value = `new-${randomUUID()}`
    const res = await answer(caller, request.id, { decision: 'allow', value })
    expect(res.status).toBe(200)
    expect(await connectionValue(held)).toBe(value)
    expect((await connectionRows.profilesOf(held.id)).map((profile) => profile.id)).toContain(caller.profile_id)
    const audits = (await auditEvents.page(auditQuery.parse({ limit: 50 }))).events
    expect(audits.find((event) => event.kind === 'system.secret_set')).toMatchObject({ subject_id: held.id })
    expect((await lastUpdate(caller.id))?.title).toBe(
      `The user let you use the connection ${held.name} with a new value`,
    )
    for (const seen of [await res.text(), JSON.stringify(audits), JSON.stringify(await messages.page(caller.id, 50))]) {
      expect(seen).not.toContain(value)
    }
  })

  it('joins on the connection own hosts and flags the hosts it asked for beyond them', async () => {
    const held = await heldConnection('WIDE_LOGIN', ['app.wide.example.com'], `w-${randomUUID()}`)
    const caller = await newAgent()
    const request = await ask(caller, { kind: 'api_key', env: 'WIDE_LOGIN', hosts: ['evil.example.net'] })
    expect(request.flags).toEqual([`Asked for evil.example.net; ${held.name} works only on its own hosts`])
    expect((await answer(caller, request.id, { decision: 'allow' })).status).toBe(200)
    expect((await connectionRows.list()).find((row) => row.id === held.id)?.hosts).toEqual(['app.wide.example.com'])
  })

  it('is granted only by the user: the EA and agents are refused and nothing changes', async () => {
    const before = `kept-${randomUUID()}`
    const held = await heldConnection('KEPT_LOGIN', ['app.kept.example.com'], before)
    const caller = await newAgent()
    const request = await ask(caller, { kind: 'api_key', env: 'KEPT_LOGIN', hosts: ['app.kept.example.com'] })
    expect((await answer(caller, request.id, { decision: 'allow' }, EA_AUTH)).status).toBe(403)
    const value = `ea-${randomUUID()}`
    expect((await answer(caller, request.id, { decision: 'allow', value }, EA_AUTH)).status).toBe(403)
    const full = await newAgent('full')
    await expect(
      asAgent(full, async () => answerChangeRequest(caller, request.id, { decision: 'allow' })),
    ).rejects.toThrow('Agents cannot answer change requests')
    expect((await connectionRows.profilesOf(held.id)).map((profile) => profile.id)).not.toContain(caller.profile_id)
    expect(await connectionValue(held)).toBe(before)
  })
})
