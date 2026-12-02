import { randomUUID } from 'node:crypto'
import type * as Sdk from '@anthropic-ai/claude-agent-sdk'
import { auditQuery, type ChangeRequest, type Task } from '@seti/shared'
import { describe, expect, it, vi } from 'vitest'
import { asAgent } from './access.js'
import { createApp } from './app.js'
import { answerChangeRequest } from './change-requests.js'
import { connectionValue } from './connection-values.js'
import { setConnectionProfiles, updateConnection } from './connections.js'
import { messages, sql, tasks } from './db.js'
import { keyHostFlags } from './key-host-flags.js'
import { settleConnection, specialHostRefusal } from './key-requests.js'
import { ASK_TOOLS, REQUEST_TOOLS } from './seti-tools/requests.js'
import { callSetiTool } from './seti-tools/server.js'
import { auditEvents } from './store/audit.js'
import { changeRequests } from './store/change-requests.js'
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
const askSecretTool = ASK_TOOLS[1]

async function newAgent(profileId?: string, level: 'self' | 'full' = 'self'): Promise<Task> {
  const id = randomUUID()
  const fields = { title: `Asker ${id.slice(0, 8)}`, repo_id: null, cwd: '/tmp', worktree: false, pr_urls: [] }
  await tasks.insert({ id, ...fields, seti_control: level, sandbox: true })
  const profile = profileId ?? (await profiles.create(`Own ${id.slice(0, 8)}`)).id
  await sql`UPDATE task SET profile_id = ${profile} WHERE id = ${id}`
  const task = await tasks.get(id)
  if (!task) {
    throw new Error('task was not stored')
  }
  return task
}

interface Asked {
  text: string
  error: boolean
  request?: ChangeRequest | undefined
}

async function ask(caller: Task, change: object): Promise<Asked> {
  if (requestChange === undefined) {
    throw new Error('no request_change tool')
  }
  const reason = 'Confirm that the real key works on the new gateway.'
  const result = await callSetiTool(requestChange, caller.id, { change, reason })
  const raw = result.content.map((block) => block.text).join('')
  if (result.isError === true) {
    return { text: raw, error: true }
  }
  const parsed = JSON.parse(raw) as { text: string; request?: ChangeRequest }
  return { text: parsed.text, error: false, request: parsed.request }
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

/** An agent whose own credential carries a connection for the variable that holds `value`. */
async function holder(env: string, hosts: string[], value: string) {
  const owner = await newAgent()
  const first = await ask(owner, { kind: 'api_key', env, hosts })
  expect((await answer(owner, first.request?.id ?? '', { decision: 'allow', value })).status).toBe(200)
  const row = (await connectionRows.list()).find((entry) => entry.env === env)
  if (row === undefined) {
    throw new Error('no connection was added')
  }
  return { owner, row }
}

const hostsOf = async (id: string) => (await connectionRows.list()).find((row) => row.id === id)?.hosts

const filed = async (asked: Asked) => {
  const request = await changeRequests.get(asked.request?.id ?? '')
  if (request === undefined) {
    throw new Error('no request was filed')
  }
  return request
}

describe('a request to send a key the agent has', () => {
  it('answers truly with nothing to ask when every host is covered', async () => {
    const { owner } = await holder('COVER_KEY', ['api.cover.example.com'], `c-${randomUUID()}`)
    const asked = await ask(owner, { kind: 'api_key', env: 'COVER_KEY', hosts: ['api.cover.example.com'] })
    expect(asked.text).toBe(
      "Seti's proxy already sends COVER_KEY to api.cover.example.com, and its placeholder is in your " +
        'environment as $COVER_KEY; use that.',
    )
    expect(await changeRequests.pending(owner.id)).toEqual([])
  })

  it('files a request for a new host, which the user allows to add exactly that host', async () => {
    const value = `n-${randomUUID()}`
    const { owner, row } = await holder('NEWHOST_KEY', ['api.newhost.example.com'], value)
    const asked = await ask(owner, { kind: 'api_key', env: 'NEWHOST_KEY', hosts: ['gw.newhost.example.com'] })
    expect(asked.text).toBe('Asked the user to let NEWHOST_KEY be sent to gw.newhost.example.com; you will be told.')
    expect(JSON.stringify(asked)).not.toContain('api.newhost.example.com')
    const request = await filed(asked)
    expect(request.change).toEqual({
      kind: 'api_key',
      env: 'NEWHOST_KEY',
      hosts: ['gw.newhost.example.com'],
      widen: true,
    })
    expect(request.existing).toEqual({
      name: row.name,
      hosts: ['api.newhost.example.com'],
      replaceable: false,
      others: 0,
    })
    expect((await answer(owner, request.id, { decision: 'allow' })).status).toBe(200)
    expect(await hostsOf(row.id)).toEqual(['api.newhost.example.com', 'gw.newhost.example.com'])
    expect(await connectionValue(row)).toBe(value)
    const update = await lastUpdate(owner.id)
    expect(update?.title).toBe("The user let Seti's proxy send NEWHOST_KEY to gw.newhost.example.com as well")
    const audits = (await auditEvents.page(auditQuery.parse({ limit: 50 }))).events
    const changed = audits.find((event) => event.kind === 'system.connection_changed' && event.subject_id === row.id)
    expect(changed?.summary).toBe(`Changed the connection ${row.name} for "${owner.title}"`)
    expect(changed?.detail).toMatchObject({ hosts: ['api.newhost.example.com', 'gw.newhost.example.com'] })
    expect(changed?.detail).toMatchObject({ asked_by: owner.id })
    for (const seen of [JSON.stringify(audits), JSON.stringify(await messages.page(owner.id, 50))]) {
      expect(seen).not.toContain(value)
    }
  })

  it('asks only for the hosts not covered yet, with Body when asked', async () => {
    const { owner, row } = await holder('MIX_KEY', ['*.mix.example.com'], `m-${randomUUID()}`)
    const hosts = ['api.mix.example.com', 'login.mixed.example.org']
    const asked = await ask(owner, { kind: 'api_key', env: 'MIX_KEY', hosts, body: true })
    expect(asked.text).toContain('be sent to login.mixed.example.org;')
    const request = await filed(asked)
    expect(request.change).toMatchObject({ hosts: ['login.mixed.example.org'], body: true, widen: true })
    expect((await answer(owner, request.id, { decision: 'allow' })).status).toBe(200)
    const after = (await connectionRows.list()).find((entry) => entry.id === row.id)
    expect(after?.hosts).toEqual(['*.mix.example.com', 'login.mixed.example.org'])
    expect(after?.body).toBe(true)
  })

  it('refuses hosts no key may go to, and flags look-alikes and international names', async () => {
    const { owner } = await holder('BAD_KEY', ['api.stripe.com'], `b-${randomUUID()}`)
    // eslint-disable-next-line sonarjs/no-hardcoded-ip -- a private address the request must refuse
    for (const host of ['api.openai.com', 'localhost', '10.0.0.8', 'https://x.example.com', 'api.github.com']) {
      expect((await ask(owner, { kind: 'api_key', env: 'BAD_KEY', hosts: [host] })).error).toBe(true)
    }
    const six = ['a', 'b', 'c', 'd', 'e', 'f'].map((label) => `${label}.bad.example.com`)
    expect((await ask(owner, { kind: 'api_key', env: 'BAD_KEY', hosts: six })).error).toBe(true)
    expect(specialHostRefusal('seti.example.org', 'seti.example.org')).toContain("this Seti's own address")
    expect(specialHostRefusal('*.example.org', 'seti.example.org')).toContain("this Seti's own address")
    expect(specialHostRefusal('api.example.org', 'seti.example.org')).toBeNull()
    const request = await filed(await ask(owner, { kind: 'api_key', env: 'BAD_KEY', hosts: ['api.strlpe.com'] }))
    expect(request.flags).toContain('api.strlpe.com looks like api.stripe.com')
    expect(keyHostFlags(['xn--strpe-1sa.com'], [])).toEqual([
      'International name: xn--strpe-1sa.com reads as str\u00edpe.com',
    ])
    expect(keyHostFlags(['api.example.net'], ['api.example.com'])).toEqual([])
  })

  it('counts the other agents the wider reach also reaches', async () => {
    const { owner, row } = await holder('SHARED_KEY', ['api.shared.example.com'], `s-${randomUUID()}`)
    await newAgent(owner.profile_id)
    const other = await newAgent()
    await setConnectionProfiles(row.id, [owner.profile_id, other.profile_id])
    const request = await filed(
      await ask(owner, { kind: 'api_key', env: 'SHARED_KEY', hosts: ['gw.shared.example.com'] }),
    )
    expect(request.existing?.others).toBe(2)
  })

  it('is answered only by the user, without a value, and settles only once the hosts are there', async () => {
    const { owner, row } = await holder('ONLY_KEY', ['api.only.example.com'], `o-${randomUUID()}`)
    const request = await filed(await ask(owner, { kind: 'api_key', env: 'ONLY_KEY', hosts: ['gw.only.example.com'] }))
    expect((await answer(owner, request.id, { decision: 'allow' }, EA_AUTH)).status).toBe(403)
    const full = await newAgent(undefined, 'full')
    await expect(
      asAgent(full, async () => answerChangeRequest(owner, request.id, { decision: 'allow' })),
    ).rejects.toThrow('Agents cannot answer change requests')
    expect((await answer(owner, request.id, { decision: 'allow', value: 'x'.repeat(20) })).status).toBe(400)
    const { name, kind, env, header, mint, body } = row
    const renamed = { name: `${name}_b`, kind, env, hosts: row.hosts, header, mint, body }
    await settleConnection(await updateConnection(row.id, renamed))
    expect((await changeRequests.get(request.id))?.state).toBe('pending')
    expect(await hostsOf(row.id)).toEqual(['api.only.example.com'])
    expect((await answer(owner, request.id, { decision: 'deny' })).status).toBe(200)
    expect((await lastUpdate(owner.id))?.title).toBe(
      'The user denied your request for ONLY_KEY sent to gw.only.example.com as well',
    )
  })

  it('has ask_secret point to request_change for a held key on new hosts', async () => {
    const { owner } = await holder('SECRET_KEY', ['api.secret.example.com'], `k-${randomUUID()}`)
    if (askSecretTool === undefined) {
      throw new Error('no ask_secret tool')
    }
    const input = { name: 'SECRET_KEY', purpose: 'Call the gateway', hosts: ['gw.secret.example.com'] }
    const result = await callSetiTool(askSecretTool, owner.id, input)
    expect(result.isError).toBe(true)
    expect(result.content.map((block) => block.text).join('')).toContain(
      "Seti's proxy does not send it to gw.secret.example.com",
    )
    expect(await changeRequests.pending(owner.id)).toEqual([])
  })
})
