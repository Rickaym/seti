import { randomUUID } from 'node:crypto'
import type * as Sdk from '@anthropic-ai/claude-agent-sdk'
import { auditQuery, type ChangeRequest, type Task } from '@seti/shared'
import { describe, expect, it, vi } from 'vitest'
import { createApp } from './app.js'
import { messages, tasks } from './db.js'
import { REQUEST_TOOLS } from './seti-tools/requests.js'
import { callSetiTool } from './seti-tools/server.js'
import { auditEvents } from './store/audit.js'
import { allowedFor } from './store/change-requests.js'
import { sandboxPolicy } from './store/sandbox.js'
import { USER_AUTH } from './test-auth.js'

vi.mock('@anthropic-ai/claude-agent-sdk', async (importOriginal) => {
  const { FakeSdk, fakeResult } = await import('./fake-sdk.js')
  const fake = new FakeSdk(function* () {
    yield fakeResult()
  })
  return { ...(await importOriginal<typeof Sdk>()), query: fake.query }
})

const app = createApp()
const [requestChange] = REQUEST_TOOLS
const LOGS = 'productionresultssa{n}.blob.core.windows.net'

async function newTask(): Promise<Task> {
  const id = randomUUID()
  const fields = { title: `Logs ${id.slice(0, 8)}`, repo_id: null, cwd: '/tmp', worktree: false, pr_urls: [] }
  await tasks.insert({ id, ...fields, seti_control: 'self', sandbox: true })
  const task = await tasks.get(id)
  if (!task) {
    throw new Error('task was not stored')
  }
  return task
}

async function ask(caller: Task, host: string | object) {
  if (requestChange === undefined) {
    throw new Error('no request_change tool')
  }
  const change = typeof host === 'string' ? { kind: 'allow_host', host } : host
  const result = await callSetiTool(requestChange, caller.id, { change, reason: 'A failed Actions log is there.' })
  const text = result.content.map((block) => block.text).join('')
  return { text, isError: 'isError' in result, request: () => (JSON.parse(text) as { request: ChangeRequest }).request }
}

const answer = async (task: Task, id: string, body: object) =>
  app.request(`/api/tasks/${task.id}/change-requests/${id}`, {
    method: 'POST',
    headers: { host: 'localhost', ...USER_AUTH, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })

const lastAudit = async (kind: string) => (await auditEvents.page(auditQuery.parse({ kind, limit: 1 }))).events.at(0)

describe('editing a host request before Allow', () => {
  it('allows the pattern the user typed in place of the asked host, and audits both', async () => {
    const caller = await newTask()
    const request = (await ask(caller, 'productionresultssa8.blob.core.windows.net')).request()
    expect((await answer(caller, request.id, { decision: 'allow', scope: 'agent', host: LOGS })).status).toBe(200)
    expect(await allowedFor(caller.id)).toContain(`${LOGS}:443`)
    expect(await lastAudit('task.change_allowed')).toMatchObject({
      actor: 'user',
      detail: { change: 'access to productionresultssa8.blob.core.windows.net:443', allowed: `${LOGS}:443` },
    })
    const [update] = (await messages.page(caller.id, 20)).messages.flatMap((row) =>
      row.kind === 'input' && row.payload.source === 'seti' ? [row.payload] : [],
    )
    expect(update).toMatchObject({ title: `The user allowed you to reach ${LOGS}:443` })
    expect(update?.body).toContain('in place of productionresultssa8.blob.core.windows.net:443')

    const covered = await ask(caller, 'productionresultssa12.blob.core.windows.net')
    expect(covered.text).toContain('already allowed')
  })

  it('refuses an edit that reaches any storage account, and a host on a request of another kind', async () => {
    const caller = await newTask()
    const request = (await ask(caller, 'productionresultssa3.blob.core.windows.net')).request()
    const broad = await answer(caller, request.id, { decision: 'allow', host: '*.blob.core.windows.net' })
    expect(broad.status).toBe(400)
    expect(await allowedFor(caller.id)).not.toContain('*.blob.core.windows.net:443')
    const key = (await ask(caller, { kind: 'api_key', env: 'LOGS_KEY', hosts: ['api.logs.example.com'] })).request()
    const keyed = await answer(caller, key.id, { decision: 'allow', host: 'a.example.com' })
    expect(keyed.status).toBe(400)
    expect(await keyed.text()).toContain('Only a host request takes a host')
  })

  it('lets an agent propose a pattern, which reaches every agent only on the user Allow', async () => {
    const caller = await newTask()
    const filed = await ask(caller, 'api*.patterns.example.com')
    expect(filed.request().flags).toEqual([
      'Pattern: Hosts named api then any letters, digits or hyphens, under patterns.example.com',
    ])
    expect((await sandboxPolicy.get()).allowed_domains).not.toContain('api*.patterns.example.com:443')
    expect((await answer(caller, filed.request().id, { decision: 'allow', scope: 'all' })).status).toBe(200)
    expect((await sandboxPolicy.get()).allowed_domains).toContain('api*.patterns.example.com:443')
  })
})
