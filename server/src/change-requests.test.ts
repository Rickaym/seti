import { randomUUID } from 'node:crypto'
import dns from 'node:dns/promises'
import type * as Sdk from '@anthropic-ai/claude-agent-sdk'
import { auditQuery, MACHINE_REFUSAL, type ChangeRequest, type SetiControlLevel, type Task } from '@seti/shared'
import { describe, expect, it, vi } from 'vitest'
import { asAgent } from './access.js'
import { createApp } from './app.js'
import { recoverApplyingChanges } from './change-request-recovery.js'
import { answerChangeRequest, expireChangeRequests, PENDING_MAX } from './change-requests.js'
import { connectionValue } from './connection-values.js'
import { setConnectionValue } from './connections.js'
import { messages, sql, tasks } from './db.js'
import { pendingRequests } from './pending-requests.js'
import { listAcks } from './request-acks.js'
import { REQUEST_TOOLS } from './seti-tools/requests.js'
import { callSetiTool } from './seti-tools/server.js'
import { auditEvents } from './store/audit.js'
import { allowedFor, changeRequests } from './store/change-requests.js'
import { connectionRows } from './store/connections.js'
import { profiles } from './store/credentials.js'
import { sandboxPolicy } from './store/sandbox.js'
import { allowTaskHost } from './task-hosts.js'
import { userApi } from './test-api.js'
import { EA_AUTH, USER_AUTH } from './test-auth.js'

/** Allow and Deny hand the agent its update at once, which starts a turn of this fake session. */
vi.mock('@anthropic-ai/claude-agent-sdk', async (importOriginal) => {
  const { FakeSdk, fakeResult } = await import('./fake-sdk.js')
  const fake = new FakeSdk(function* () {
    yield fakeResult()
  })
  return { ...(await importOriginal<typeof Sdk>()), query: fake.query }
})

/** Whether the agent's running sandbox took the allowed connection; none runs in these tests. */
const live = vi.hoisted(() => ({ now: vi.fn(async (_task: Task) => Promise.resolve(false)) }))
vi.mock('./live-connections.js', () => ({ connectionsNow: live.now }))

const app = createApp()
const { sendRaw } = userApi(app)
const [requestChange] = REQUEST_TOOLS

async function newTask(level: SetiControlLevel = 'self', sandbox = true): Promise<Task> {
  const id = randomUUID()
  const fields = { title: `Asker ${id.slice(0, 8)}`, repo_id: null, cwd: '/tmp', worktree: false, pr_urls: [] }
  await tasks.insert({ id, ...fields, seti_control: level, sandbox })
  const task = await tasks.get(id)
  if (!task) {
    throw new Error('task was not stored')
  }
  return task
}

async function ask(caller: Task, change: object, reason = 'The build fetches its fixtures from there.') {
  if (requestChange === undefined) {
    throw new Error('no request_change tool')
  }
  const result = await callSetiTool(requestChange, caller.id, { change, reason })
  const text = result.content.map((block) => block.text).join('')
  return { text, isError: 'isError' in result, json: () => JSON.parse(text) as { request: ChangeRequest } }
}

const answer = async (task: Task, id: string, body: object, auth: Record<string, string> = USER_AUTH) =>
  sendRaw('POST', `/tasks/${task.id}/change-requests/${id}`, body, auth)

const updates = async (taskId: string) =>
  (await messages.page(taskId, 20)).messages.flatMap((row) =>
    row.kind === 'input' && row.payload.source === 'seti' ? [row.payload] : [],
  )

const lastAudit = async (kind: string) => (await auditEvents.page(auditQuery.parse({ kind, limit: 1 }))).events.at(0)

describe('request_change', () => {
  it('files one request per change, shows it as the reason line and audits the agent', async () => {
    const caller = await newTask()
    const filed = await ask(caller, { kind: 'allow_host', host: 'fixtures.example.com' })
    expect(filed.isError).toBe(false)
    const { request } = filed.json()
    expect(request).toMatchObject({ state: 'pending', change: { host: 'fixtures.example.com', port: 443 } })
    expect((await tasks.get(caller.id))?.blocked).toBe('Asks for access to fixtures.example.com:443')
    expect((await ask(caller, { kind: 'allow_host', host: 'fixtures.example.com' })).text).toContain(
      'already waits for the user',
    )
    expect(await lastAudit('task.change_requested')).toMatchObject({
      actor: 'agent',
      subject_id: caller.id,
      detail: { agent_id: caller.id, request_id: request.id, reason: 'The build fetches its fixtures from there.' },
    })
  })

  it.each([
    ['localhost', "this machine's own services"],
    // eslint-disable-next-line sonarjs/no-hardcoded-ip -- a private address the request must refuse
    ['10.1.2.3', 'never requestable'],
    ['*.com', 'whole top-level domain'],
    ['*.co.uk', 'Every site under co.uk belongs to someone else'],
    ['*.github.io', 'reaches any GitHub Pages site, including ones other people control'],
    ['*.blob.core.windows.net', 'reaches any Azure storage account, including ones other people control'],
  ])('refuses %s outright', async (host, refusal) => {
    const result = await ask(await newTask(), { kind: 'allow_host', host })
    expect(result).toMatchObject({ isError: true })
    expect(result.text).toContain(refusal)
  })

  it('flags a wildcard, refuses an unsandboxed agent, says when nothing is needed, and caps pending ones', async () => {
    const caller = await newTask()
    expect((await ask(caller, { kind: 'allow_host', host: '*.example.org' })).json().request.flags).toEqual([
      'Wildcard: every subdomain of example.org',
    ])
    const loose = await newTask('self', false)
    expect((await ask(loose, { kind: 'allow_host', host: 'a.example.com' })).text).toContain('reach hosts directly')
    expect((await ask(loose, { kind: 'api_key', env: 'DOCS_KEY', hosts: ['api.example.com'] })).text).toContain(
      'ask for a key with ask_secret',
    )
    expect((await ask(caller, { kind: 'allow_host', host: 'github.com' })).text).toContain('already reach')
    for (const n of [1, 2, 3, 4]) {
      expect((await ask(caller, { kind: 'allow_host', host: `h${String(n)}.example.com` })).isError).toBe(false)
    }
    const over = await ask(caller, { kind: 'allow_host', host: 'over.example.com' })
    expect(over.text).toContain(`At most ${String(PENDING_MAX)} of your requests can wait`)
  })

  it('is refused for an agent with Seti control off', async () => {
    const result = await ask(await newTask('off'), { kind: 'allow_host', host: 'x.example.com' })
    expect(result.text).toContain('Seti control is off')
  })
})

describe('answering a request', () => {
  it("is the user's alone: the EA and agents are refused", async () => {
    const caller = await newTask()
    const { request } = (await ask(caller, { kind: 'allow_host', host: 'ea.example.com' })).json()
    expect((await answer(caller, request.id, { decision: 'allow' }, EA_AUTH)).status).toBe(403)
    const full = await newTask('full')
    await expect(
      asAgent(full, async () => answerChangeRequest(caller, request.id, { decision: 'allow' })),
    ).rejects.toThrow('Agents cannot answer change requests')
    expect((await tasks.get(caller.id))?.blocked).not.toBeNull()
  })

  it('allows a host for the agent alone, tells it, clears its reason line and audits the user', async () => {
    const caller = await newTask()
    const other = await newTask()
    const { request } = (await ask(caller, { kind: 'allow_host', host: 'one.example.com', port: 8443 })).json()
    const res = await answer(caller, request.id, { decision: 'allow', scope: 'agent' })
    expect(res.status).toBe(200)
    expect(await allowedFor(caller.id)).toContain('one.example.com:8443')
    expect(await allowedFor(other.id)).not.toContain('one.example.com:8443')
    expect((await sandboxPolicy.get()).allowed_domains).not.toContain('one.example.com:8443')
    expect((await tasks.get(caller.id))?.blocked).toBeNull()
    expect(await updates(caller.id)).toEqual([
      expect.objectContaining({ kind: 'allowed', title: 'The user allowed you to reach one.example.com:8443' }),
    ])
    expect(await lastAudit('task.change_allowed')).toMatchObject({
      actor: 'user',
      subject_id: caller.id,
      detail: { title: caller.title, request_id: request.id, scope: 'agent' },
    })
    expect((await answer(caller, request.id, { decision: 'deny' })).status).toBe(409)
  })

  it('takes one answer when an allow and a deny arrive at once, and applies only the one it kept', async () => {
    const caller = await newTask()
    const { request } = (await ask(caller, { kind: 'allow_host', host: 'race.example.com' })).json()
    const [allow, deny] = await Promise.all([
      answer(caller, request.id, { decision: 'allow', scope: 'agent' }),
      answer(caller, request.id, { decision: 'deny' }),
    ])
    expect([allow.status, deny.status].toSorted((a, b) => a - b)).toEqual([200, 409])
    expect((await allowedFor(caller.id)).includes('race.example.com:443')).toBe(allow.status === 200)
    expect((await pendingRequests(caller.id)).access).toEqual([])
  })

  it('keeps a claimed request from the expiry sweep, so an allow that applied still settles', async () => {
    const caller = await newTask()
    const { request } = (await ask(caller, { kind: 'allow_host', host: 'slow.example.com' })).json()
    expect(await changeRequests.claim(request.id, new Date().toISOString(), 'agent', null)).toBeDefined()
    await sql`UPDATE change_request SET expires_at = ${new Date(Date.now() - 1000).toISOString()} WHERE id = ${request.id}`
    await expireChangeRequests()
    expect((await changeRequests.get(request.id))?.state).toBe('applying')
    expect(await changeRequests.finish(request.id)).toMatchObject({ state: 'allowed' })
  })

  it('refuses a Deny while an allow applies, and after a restart records the change that applied', async () => {
    const caller = await newTask()
    const { request } = (await ask(caller, { kind: 'allow_host', host: 'cut.example.com' })).json()
    await changeRequests.claim(request.id, new Date().toISOString(), 'agent', 'cut.example.com:443')
    await allowTaskHost(caller, 'cut.example.com:443')
    expect((await answer(caller, request.id, { decision: 'deny' })).status).toBe(409)
    await recoverApplyingChanges()
    expect((await changeRequests.get(request.id))?.state).toBe('allowed')
    expect(await lastAudit('task.change_recovered')).toMatchObject({
      actor: 'system',
      subject_id: caller.id,
      detail: { request_id: request.id, outcome: 'allowed' },
    })
    expect((await answer(caller, request.id, { decision: 'deny' })).status).toBe(409)
  })

  it('puts a request whose change never applied back to pending after a restart, so Deny answers it', async () => {
    const caller = await newTask()
    const { request } = (await ask(caller, { kind: 'allow_host', host: 'never.example.com' })).json()
    await changeRequests.claim(request.id, new Date().toISOString(), 'agent', 'never.example.com:443')
    await recoverApplyingChanges()
    expect((await changeRequests.get(request.id))?.state).toBe('pending')
    expect(await lastAudit('task.change_recovered')).toMatchObject({ detail: { outcome: 'pending' } })
    expect((await answer(caller, request.id, { decision: 'deny' })).status).toBe(200)
    expect(await allowedFor(caller.id)).not.toContain('never.example.com:443')
  })

  it('allows a host for every agent on the shared allowlist', async () => {
    const caller = await newTask()
    const { request } = (await ask(caller, { kind: 'allow_host', host: 'all.example.com' })).json()
    expect((await answer(caller, request.id, { decision: 'allow', scope: 'all' })).status).toBe(200)
    expect((await sandboxPolicy.get()).allowed_domains).toContain('all.example.com:443')
    expect(await lastAudit('system.sandbox_changed')).toMatchObject({
      detail: { domains_added: ['all.example.com:443'] },
    })
  })

  it('denies, and tells the agent not to ask again', async () => {
    const caller = await newTask()
    const { request } = (await ask(caller, { kind: 'allow_host', host: 'no.example.com' })).json()
    expect((await answer(caller, request.id, { decision: 'deny' })).status).toBe(200)
    expect(await allowedFor(caller.id)).not.toContain('no.example.com:443')
    expect((await updates(caller.id)).at(-1)).toMatchObject({ kind: 'denied' })
    expect(await lastAudit('task.change_denied')).toMatchObject({ actor: 'user', subject_id: caller.id })
  })

  it('allows a key request by adding a connection with no value to the agent credential', async () => {
    const caller = await newTask()
    const change = { kind: 'api_key', env: 'FIXTURE_API_KEY', hosts: ['api.fixture.example.com'] }
    const { request } = (await ask(caller, change)).json()
    expect((await answer(caller, request.id, { decision: 'allow' })).status).toBe(200)
    const [update] = await updates(caller.id)
    expect(update).toMatchObject({ kind: 'allowed', title: 'The user added the connection FIXTURE_API_KEY' })
    const made = (await connectionRows.list()).find((row) => row.env === 'FIXTURE_API_KEY')
    expect(made).toMatchObject({ name: 'fixture_api_key', hosts: ['api.fixture.example.com'], slots: {} })
    expect((await connectionRows.profilesOf(made?.id ?? '')).map((profile) => profile.id)).toEqual([caller.profile_id])
    const value = `fixture-${randomUUID()}`
    await setConnectionValue(made?.id ?? '', 'value', value)
    expect(JSON.stringify(await messages.page(caller.id, 50))).not.toContain(value)
    expect(JSON.stringify(await auditEvents.page(auditQuery.parse({ limit: 20 })))).not.toContain(value)
    expect((await ask(caller, change)).text).toContain(
      "Seti's proxy already sends FIXTURE_API_KEY to api.fixture.example.com",
    )
  })

  it('tells the agent it can use the variable in this turn once its running sandbox took it', async () => {
    const caller = await newTask()
    const later = { kind: 'api_key', env: 'LATER_API_KEY', hosts: ['api.later.example.com'] }
    const first = (await ask(caller, later)).json()
    expect((await answer(caller, first.request.id, { decision: 'allow' })).status).toBe(200)
    expect((await updates(caller.id)).at(-1)?.body).toMatch(/^From your next turn your session has \$LATER_API_KEY/)
    live.now.mockResolvedValueOnce(true)
    const now = { kind: 'api_key', env: 'NOW_API_KEY', hosts: ['api.now.example.com'] }
    const second = (await ask(caller, now)).json()
    expect((await answer(caller, second.request.id, { decision: 'allow' })).status).toBe(200)
    expect(live.now).toHaveBeenLastCalledWith(expect.objectContaining({ id: caller.id }))
    const body = (await updates(caller.id)).at(-1)?.body ?? ''
    expect(body).toMatch(/^Your bash commands have \$NOW_API_KEY from now on, so carry on with your work in this turn/)
    expect(body).toContain(
      "It holds a placeholder that Seti's proxy swaps for the key on its hosts once the user pastes it",
    )
    expect(body).not.toMatch(/next turn|\d/)
  })

  it('allows a request for request bodies by turning on Body, also for a variable the agent has', async () => {
    const caller = await newTask()
    const change = { kind: 'api_key', env: 'LOGIN_PASSWORD', hosts: ['app.login.example.com'] }
    const first = (await ask(caller, change)).json()
    expect((await answer(caller, first.request.id, { decision: 'allow' })).status).toBe(200)
    const made = (await connectionRows.list()).find((row) => row.env === 'LOGIN_PASSWORD')
    expect(made?.body).toBe(false)
    const bodies = { ...change, body: true }
    const asked = await ask(caller, bodies)
    expect(asked.text).not.toContain('already sends')
    const { request } = asked.json()
    expect(request.change).toEqual(bodies)
    expect((await answer(caller, request.id, { decision: 'allow' })).status).toBe(200)
    expect((await connectionRows.list()).find((row) => row.env === 'LOGIN_PASSWORD')?.body).toBe(true)
    expect(await lastAudit('system.connection_changed')).toMatchObject({ actor: 'user', detail: { body: true } })
    expect((await ask(caller, bodies)).text).toContain(
      'already sends LOGIN_PASSWORD to app.login.example.com, in request bodies too',
    )
    const fresh = await newTask()
    const other = { kind: 'api_key', env: 'OTHER_LOGIN', hosts: ['other.login.example.com'], body: true }
    const filed = (await ask(fresh, other)).json()
    expect((await answer(fresh, filed.request.id, { decision: 'allow' })).status).toBe(200)
    expect((await connectionRows.list()).find((row) => row.env === 'OTHER_LOGIN')?.body).toBe(true)
  })

  it('allows a key request with the pasted key, which reaches only the connection', async () => {
    const caller = await newTask()
    const change = { kind: 'api_key', env: 'PASTED_API_KEY', hosts: ['api.pasted.example.com'] }
    const { request } = (await ask(caller, change)).json()
    const value = `pasted-${randomUUID()}`
    const res = await answer(caller, request.id, { decision: 'allow', value })
    expect(res.status).toBe(200)
    const made = (await connectionRows.list()).find((row) => row.env === 'PASTED_API_KEY')
    if (made === undefined) {
      throw new Error('no connection was added')
    }
    expect(await connectionValue(made)).toBe(value)
    expect((await connectionRows.profilesOf(made.id)).map((profile) => profile.id)).toEqual([caller.profile_id])
    const update = (await updates(caller.id)).at(-1)
    expect(update).toMatchObject({
      kind: 'allowed',
      title: 'The user added the connection PASTED_API_KEY with its key',
    })
    expect(`${update?.title ?? ''} ${update?.body ?? ''}`).not.toMatch(/\d/)
    expect(await lastAudit('system.secret_set')).toMatchObject({ subject_id: made.id, detail: { slot: 'value' } })
    const rows = await sql`SELECT * FROM change_request WHERE id = ${request.id}`
    const listed = await sendRaw('GET', `/tasks/${caller.id}/change-requests`)
    for (const seen of [
      await res.text(),
      await listed.text(),
      JSON.stringify(rows),
      JSON.stringify(await messages.page(caller.id, 50)),
      JSON.stringify(await auditEvents.page(auditQuery.parse({ limit: 50 }))),
    ]) {
      expect(seen).not.toContain(value)
    }
  })

  it('takes a key only from the user, for a connection request, and never echoes it', async () => {
    const caller = await newTask()
    const keyed = (
      await ask(caller, { kind: 'api_key', env: 'REFUSED_KEY', hosts: ['api.refused.example.com'] })
    ).json()
    const value = `refused-${randomUUID()}`
    const ea = await answer(caller, keyed.request.id, { decision: 'allow', value }, EA_AUTH)
    expect(ea.status).toBe(403)
    const full = await newTask('full')
    await expect(
      asAgent(full, async () => answerChangeRequest(caller, keyed.request.id, { decision: 'allow', value })),
    ).rejects.toThrow('Agents cannot answer change requests')
    expect((await connectionRows.list()).some((row) => row.env === 'REFUSED_KEY')).toBe(false)
    const blank = await answer(caller, keyed.request.id, { decision: 'allow', value: '   ' })
    expect(blank.status).toBe(400)
    const hostAsk = (await ask(caller, { kind: 'allow_host', host: 'keyless.example.com' })).json()
    const onHost = await answer(caller, hostAsk.request.id, { decision: 'allow', value })
    expect(onHost.status).toBe(400)
    for (const seen of [await ea.text(), await blank.text(), await onHost.text()]) {
      expect(seen).not.toContain(value)
    }
    expect(await allowedFor(caller.id)).not.toContain('keyless.example.com:443')
  })

  it('names a request for a connection that holds a value as its use, not as a new secret', async () => {
    const first = await newTask()
    const change = { kind: 'api_key', env: 'NAMED_LOGIN', hosts: ['app.named.example.com'] }
    const fresh = (await ask(first, change)).json().request
    expect(fresh.existing).toBeNull()
    expect((await lastAudit('task.change_requested'))?.summary).toContain('a new secret NAMED_LOGIN')
    expect((await answer(first, fresh.id, { decision: 'allow', value: `v-${randomUUID()}` })).status).toBe(200)
    const other = await profiles.create(`Named ${randomUUID().slice(0, 8)}`)
    const second = { ...(await newTask()), profile_id: other.id }
    await sql`UPDATE task SET profile_id = ${other.id} WHERE id = ${second.id}`
    const { request } = (await ask(second, { ...change, body: true })).json()
    expect(request.existing).toEqual({
      name: 'named_login',
      hosts: ['app.named.example.com'],
      replaceable: true,
      others: null,
    })
    expect((await pendingRequests(second.id)).access).toEqual([
      expect.objectContaining({
        label: 'Use connection',
        summary: 'use of the existing connection named_login for app.named.example.com, in request bodies too',
      }),
    ])
  })

  it('expires a request nobody answered and tells the agent', async () => {
    const caller = await newTask()
    const { request } = (await ask(caller, { kind: 'allow_host', host: 'late.example.com' })).json()
    await sql`UPDATE change_request SET expires_at = ${new Date(Date.now() - 1000).toISOString()} WHERE id = ${request.id}`
    await expireChangeRequests()
    expect((await updates(caller.id)).at(-1)).toMatchObject({ kind: 'expired' })
    expect((await tasks.get(caller.id))?.blocked).toBeNull()
    expect(await lastAudit('task.change_expired')).toMatchObject({ actor: 'system', subject_id: caller.id })
    expect((await listAcks(caller.id)).acks).toMatchObject([
      { reason: 'timed_out', outcome: 'expired', what: 'access to late.example.com:443' },
    ])
  })
})

describe("this machine's own services", () => {
  const resolvesHome = () => vi.spyOn(dns, 'lookup').mockResolvedValue([{ address: '127.0.0.1', family: 4 }] as never)

  it('refuses a request for a name that resolves to this machine, with the reason', async () => {
    const lookup = resolvesHome()
    try {
      const result = await ask(await newTask(), { kind: 'allow_host', host: 'home.example.com', port: 3006 })
      expect(result).toMatchObject({ isError: true })
      expect(result.text).toContain(MACHINE_REFUSAL)
    } finally {
      lookup.mockRestore()
    }
  })

  it('refuses Allow with a host edited to this machine, and Settings adding one', async () => {
    const caller = await newTask()
    const { request } = (await ask(caller, { kind: 'allow_host', host: 'edited.example.com' })).json()
    const lookup = resolvesHome()
    try {
      const res = await answer(caller, request.id, { decision: 'allow', scope: 'all', host: 'edited.example.com' })
      expect(res.status).toBe(400)
      expect(await res.text()).toContain(MACHINE_REFUSAL)
    } finally {
      lookup.mockRestore()
    }
    const policy = await sandboxPolicy.get()
    const added = { ...policy, allowed_domains: [...policy.allowed_domains, 'localhost:3006'] }
    const res = await sendRaw('PUT', '/sandbox', added, USER_AUTH)
    expect(res.status).toBe(400)
    expect(await res.text()).toContain(`localhost:3006: ${MACHINE_REFUSAL}`)
    expect((await sandboxPolicy.get()).allowed_domains).not.toContain('localhost:3006')
  })

  it('keeps an entry saved before, so other changes to the list still save', async () => {
    const policy = await sandboxPolicy.get()
    await sandboxPolicy.save({ ...policy, allowed_domains: [...policy.allowed_domains, 'localhost:4000'] })
    try {
      const kept = await sandboxPolicy.get()
      const res = await sendRaw('PUT', '/sandbox', { ...kept, hidden_paths: ['/srv/hidden'] }, USER_AUTH)
      expect(res.status).toBe(200)
    } finally {
      await sandboxPolicy.save(policy)
    }
  })
})
