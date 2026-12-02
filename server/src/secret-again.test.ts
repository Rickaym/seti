import { randomUUID } from 'node:crypto'
import type { PendingRequests, Question, Task } from '@seti/shared'
import { describe, expect, it, vi } from 'vitest'
import { asAgent } from './access.js'
import { createApp } from './app.js'
import { setConnectionProfiles } from './connections.js'
import { sql, tasks } from './db.js'
import { placeKeyRequest } from './key-requests.js'
import { pendingRequests } from './pending-requests.js'
import { supplySecret } from './secret-questions.js'
import { secret } from './secrets.js'
import { ASK_TOOLS } from './seti-tools/requests.js'
import { callSetiTool } from './seti-tools/server.js'
import { auditEvents } from './store/audit.js'
import { connectionRows } from './store/connections.js'
import { profiles } from './store/credentials.js'
import { EA_AUTH, USER_AUTH } from './test-auth.js'

vi.mock('./aws-access.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  sandboxed: async () => Promise.resolve(true),
}))
vi.mock('./live-connections.js', () => ({ connectionsNow: async () => Promise.resolve(true) }))

const app = createApp()
const askSecretTool = ASK_TOOLS.find((each) => each.name === 'ask_secret')
const fixtureValue = () => ['fixture', 'value', randomUUID()].join('-')
const HOSTS = ['api.again.example.com']

/** A sandboxed agent on a credential of its own. */
async function newAgent(profileId?: string): Promise<Task> {
  const id = `again-${randomUUID()}`
  await tasks.insert({
    id,
    title: `Asker ${id.slice(6, 14)}`,
    repo_id: null,
    cwd: '/tmp',
    worktree: false,
    pr_urls: [],
  })
  const profile = profileId ?? (await profiles.create(`Own ${id.slice(6, 14)}`)).id
  await sql`UPDATE task SET profile_id = ${profile} WHERE id = ${id}`
  const task = await tasks.get(id)
  if (task === undefined) {
    throw new Error('task was not stored')
  }
  return task
}

/** An agent whose credential carries a connection for a fresh variable, with a value or none. */
async function holder(value: string | undefined) {
  const task = await newAgent()
  const env = `AGAIN_${randomUUID().slice(0, 8).toUpperCase()}`
  await placeKeyRequest(task, { kind: 'api_key', env, hosts: HOSTS }, value)
  return { task, env }
}

const call = async (task: Task, input: object) => {
  if (askSecretTool === undefined) {
    throw new Error('no ask_secret tool')
  }
  return callSetiTool(askSecretTool, task.id, { purpose: 'For the GPU rentals', hosts: HOSTS, ...input })
}
const text = (result: Awaited<ReturnType<typeof call>>) => result.content.map((block) => block.text).join('')

async function request(path: string, init: { body?: unknown; auth?: object } = {}) {
  const res = await app.request(`/api${path}`, {
    method: init.body === undefined ? 'GET' : 'POST',
    headers: { host: 'localhost', ...USER_AUTH, 'content-type': 'application/json', ...init.auth },
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  })
  return { status: res.status, data: ((await res.json()) as { data: unknown }).data }
}

/** The agent's open secret question once it is recorded and its reason line set. */
async function openQuestion(taskId: string): Promise<Question> {
  return vi.waitFor(
    async () => {
      const [open] = (await request(`/questions?task_id=${taskId}`)).data as Question[]
      if (open?.kind !== 'secret') {
        throw new Error('no secret question yet')
      }
      expect((await tasks.get(taskId))?.blocked).toMatch(/^Asks a question: /)
      return open
    },
    { interval: 10 },
  )
}

/** What one ask with a reason answers: opened, refused while open, and refused after Deny. */
async function askThrice(task: Task, env: string) {
  const first = call(task, { name: env, reason: 'The service answers 401 with this key' })
  const question = await openQuestion(task.id)
  const whileOpen = text(await call(task, { name: env, reason: 'Still 401' }))
  expect(
    (await request('/questions/answers', { body: { items: [{ action: 'dismiss', id: question.id }] } })).status,
  ).toBe(200)
  const denied = text(await first)
  const afterDeny = text(await call(task, { name: env, reason: 'Still 401' }))
  return { question, whileOpen, denied, afterDeny }
}

const neutral = (answer: string, env: string) => answer.replaceAll(env, 'NAME')

describe('ask_secret for a variable the agent already has', () => {
  it('without a reason says how to ask for a new value, the same whether a value is stored or not', async () => {
    const full = await holder(fixtureValue())
    const empty = await holder(undefined)
    const fullText = text(await call(full.task, { name: full.env }))
    const emptyText = text(await call(empty.task, { name: empty.env }))
    expect(fullText).toContain('call ask_secret again with a reason saying what it answered')
    expect(neutral(fullText, full.env)).toBe(neutral(emptyText, empty.env))
    expect((await request(`/questions?task_id=${full.task.id}`)).data).toEqual([])
  })

  it('answers the agent the same with a value stored or none, and rate-limits it', async () => {
    const full = await holder(fixtureValue())
    const empty = await holder(undefined)
    const fromFull = await askThrice(full.task, full.env)
    const fromEmpty = await askThrice(empty.task, empty.env)
    for (const key of ['whileOpen', 'denied', 'afterDeny'] as const) {
      expect(neutral(fromFull[key], full.env)).toBe(neutral(fromEmpty[key], empty.env))
    }
    expect(fromFull.whileOpen).toContain('already waits for the user')
    expect(fromFull.afterDeny).toContain('denied a new value')
    expect(fromFull.question.secret).toMatchObject({ reason: 'The service answers 401 with this key', hosts: HOSTS })
    expect(fromFull.question.secret?.replaces).toEqual({ connection: full.env.toLowerCase(), others: 0 })
    expect(fromEmpty.question.secret?.replaces).toBeUndefined()
  })

  it("replaces the value only on the user's Save, tells the agent to go on, and keeps it out of every store", async () => {
    const before = fixtureValue()
    const { task, env } = await holder(before)
    await newAgent(task.profile_id)
    const asked = call(task, { name: env, reason: 'The service answers 403 with this key' })
    const question = await openQuestion(task.id)
    expect(question.secret?.replaces).toEqual({ connection: env.toLowerCase(), others: 1 })
    const own: PendingRequests = await pendingRequests(task.id)
    expect(own.questions[0]?.secret?.replaces).toBeUndefined()
    const listed = (await request(`/requests?task_id=${task.id}`)).data as PendingRequests
    expect(listed.questions[0]?.secret?.replaces?.others).toBe(1)
    expect((await tasks.get(task.id))?.blocked).toContain(`a new value of the secret ${env}, The service answers 403`)
    const value = fixtureValue()
    expect((await request(`/questions/${question.id}/secret`, { body: { value }, auth: EA_AUTH })).status).toBe(403)
    await expect(asAgent(task, async () => supplySecret(question.id, value))).rejects.toThrow(
      'Agents cannot answer a secret question',
    )
    const row = async () => (await connectionRows.list()).find((entry) => entry.env === env)
    const stored = async () => {
      const slot = (await row())?.slots.value
      return slot === undefined ? null : secret(slot)
    }
    expect(await stored()).toBe(before)
    expect((await request(`/questions/${question.id}/secret`, { body: { value } })).status).toBe(200)
    const answer = text(await asked)
    expect(answer).toBe(
      `The user saved a new value of ${env} for ${HOSTS.join(', ')}. Your $${env} placeholder stays the same ` +
        "and Seti's proxy now adds it, so retry in this turn; never print it.",
    )
    expect(await stored()).toBe(value)
    await auditEvents.settled()
    const audited = await auditEvents.latest('system.secret_set')
    expect(audited?.detail).toMatchObject({ connection: env.toLowerCase(), slot: 'value', asked_by: task.id })
    const everything = JSON.stringify([
      await sql`SELECT * FROM question WHERE task_id = ${task.id}`,
      await sql`SELECT summary, detail FROM audit_event`,
      answer,
    ])
    expect(everything).not.toContain(value)
    expect(everything).not.toContain(before)
  })

  it("names and replaces only the connection in the asker's credential", async () => {
    const before = fixtureValue()
    const { task, env } = await holder(before)
    const otherValue = fixtureValue()
    const other = await holder(otherValue)
    const valueOf = async (name: string) => {
      const slot = (await connectionRows.list()).find((entry) => entry.env === name)?.slots.value
      return slot === undefined ? null : secret(slot)
    }
    const twin = await request('/connections', {
      body: { name: `twin_${env.toLowerCase()}`, kind: 'key', env, hosts: ['twin.example.com'] },
    })
    expect(twin.status).toBe(409)
    const asked = call(task, { name: env, reason: 'The service answers 401 with this key' })
    const question = await openQuestion(task.id)
    expect(question.secret?.replaces?.connection).toBe(env.toLowerCase())
    const held = (await connectionRows.list()).find((entry) => entry.env === env)
    if (held === undefined) {
      throw new Error('no held connection')
    }
    await setConnectionProfiles(held.id, [])
    expect((await openQuestion(task.id)).secret?.replaces).toBeUndefined()
    const saved = await request(`/questions/${question.id}/secret`, { body: { value: fixtureValue() } })
    expect(saved.status).toBe(409)
    expect(await valueOf(env)).toBe(before)
    expect(await valueOf(other.env)).toBe(otherValue)
    expect(await connectionRows.profilesOf(held.id)).toHaveLength(0)
    await request('/questions/answers', { body: { items: [{ action: 'dismiss', id: question.id }] } })
    expect(text(await asked)).toContain('dismissed')
  })
})
