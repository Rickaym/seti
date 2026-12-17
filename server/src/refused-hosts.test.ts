import { randomUUID } from 'node:crypto'
import type * as Sdk from '@anthropic-ai/claude-agent-sdk'
import { auditQuery, MACHINE_REFUSAL, type MessageRow, type Task } from '@seti/shared'
import { describe, expect, it, vi } from 'vitest'
import { asAgent, asMod } from './access.js'
import { createApp } from './app.js'
import { allowRefusedHost } from './change-requests.js'
import { messages, tasks } from './db.js'
import { MAX_REFUSED_HOSTS, refusalReporter } from './egress-refusals.js'
import { noteRefusedHost } from './refused-hosts.js'
import { appendMessage } from './session-ingest.js'
import { auditEvents } from './store/audit.js'
import { allowedFor } from './store/change-requests.js'
import { refusedHostLines } from './store/refused-hosts.js'
import { userApi } from './test-api.js'
import { EA_AUTH, USER_AUTH } from './test-auth.js'

/** Allow hands the agent its update at once, which starts a turn of this fake session. */
vi.mock('@anthropic-ai/claude-agent-sdk', async (importOriginal) => {
  const { FakeSdk, fakeResult } = await import('./fake-sdk.js')
  const fake = new FakeSdk(function* () {
    yield fakeResult()
  })
  return { ...(await importOriginal<typeof Sdk>()), query: fake.query }
})

const app = createApp()
const { sendRaw } = userApi(app)

async function newTask(): Promise<Task> {
  const id = randomUUID()
  const fields = { title: `Fetcher ${id.slice(0, 8)}`, repo_id: null, cwd: '/tmp', worktree: false, pr_urls: [] }
  await tasks.insert({ id, ...fields, sandbox: true })
  const task = await tasks.get(id)
  if (!task) {
    throw new Error('task was not stored')
  }
  return task
}

const lines = async (taskId: string) =>
  (await messages.page(taskId, 20)).messages.flatMap((row: MessageRow) =>
    row.kind === 'seti' && row.payload.refused_host !== undefined ? [row.payload] : [],
  )

const allowHost = async (task: Task, host: string, auth = USER_AUTH, scope = 'agent') =>
  sendRaw('POST', `/tasks/${task.id}/refused-hosts`, { host, scope }, auth)

describe('hosts the sandbox refused', () => {
  it('reports the first refusal at once and later ones as a count every few seconds', () => {
    vi.useFakeTimers()
    try {
      const reports: [string, number][] = []
      const refused = refusalReporter((host, count) => reports.push([host, count]))
      refused('index.crates.io')
      for (let i = 0; i < 40; i += 1) {
        refused('index.crates.io')
      }
      refused('static.rust-lang.org')
      expect(reports).toEqual([
        ['index.crates.io', 1],
        ['static.rust-lang.org', 1],
      ])
      vi.advanceTimersByTime(5000)
      expect(reports.at(-1)).toEqual(['index.crates.io', 41])
    } finally {
      vi.useRealTimers()
    }
  })

  it('reports no more than its cap of distinct hosts', () => {
    const reports: string[] = []
    const refused = refusalReporter((host) => reports.push(host))
    for (let i = 0; i <= MAX_REFUSED_HOSTS; i += 1) {
      refused(`h${String(i)}.example.com`)
    }
    expect(reports).toHaveLength(MAX_REFUSED_HOSTS)
  })

  it('writes one quiet line per host, audited once, and counts later refusals on it', async () => {
    const task = await newTask()
    await noteRefusedHost(task.id, { host: 'index.crates.io', port: 443, count: 1 }, appendMessage)
    await noteRefusedHost(task.id, { host: 'index.crates.io', port: 443, count: 12 }, appendMessage)
    await noteRefusedHost(task.id, { host: 'index.crates.io', port: 443, count: 3 }, appendMessage)
    expect(await lines(task.id)).toEqual([
      {
        error: 'Sandbox refused index.crates.io',
        refused_host: 'index.crates.io',
        refused_port: 443,
        refused_count: 12,
      },
    ])
    const audited = await auditEvents.page(auditQuery.parse({ kind: 'task.host_refused', limit: 200 }))
    const own = audited.events.filter((event) => event.subject_id === task.id)
    expect(own.map((event) => event.detail)).toEqual([{ title: task.title, host: 'index.crates.io', port: 443 }])
    expect((await tasks.get(task.id))?.blocked).toBeNull()
  })

  it('names only a host the user could allow, and no more hosts than the cap', async () => {
    const task = await newTask()
    const hostile = ['<img src=x onerror=alert(1)>', '*.github.com', 'a.example.com/b.example.com', 'localhost']
    for (const host of [...hostile, 'Upper.example.com', `${'a'.repeat(250)}.com`]) {
      await noteRefusedHost(task.id, { host, port: 443, count: 1 }, appendMessage)
    }
    expect(await lines(task.id)).toEqual([])
    for (let i = 0; i <= MAX_REFUSED_HOSTS; i += 1) {
      await noteRefusedHost(task.id, { host: `h${String(i)}.example.com`, port: 443, count: 1 }, appendMessage)
    }
    expect(await lines(task.id)).toHaveLength(MAX_REFUSED_HOSTS)
    const audited = await auditEvents.page(auditQuery.parse({ kind: 'task.host_refused', limit: 200 }))
    expect(audited.events.filter((event) => event.subject_id === task.id)).toHaveLength(MAX_REFUSED_HOSTS)
  })

  it('keeps one line per host and port, naming a port that is not 443', async () => {
    const task = await newTask()
    await noteRefusedHost(task.id, { host: 'db.example.com', port: 8443, count: 1 }, appendMessage)
    await noteRefusedHost(task.id, { host: 'db.example.com', port: 443, count: 1 }, appendMessage)
    await noteRefusedHost(task.id, { host: 'db.example.com', port: 8443, count: 5 }, appendMessage)
    expect(await lines(task.id)).toEqual(
      expect.arrayContaining([
        {
          error: 'Sandbox refused db.example.com:8443',
          refused_host: 'db.example.com',
          refused_port: 8443,
          refused_count: 5,
        },
        {
          error: 'Sandbox refused db.example.com',
          refused_host: 'db.example.com',
          refused_port: 443,
          refused_count: 1,
        },
      ]),
    )
    expect(await refusedHostLines.list(task.id)).toEqual([
      { host: 'db.example.com', port: 8443, count: 5, reason: 'allowlist' },
      { host: 'db.example.com', port: 443, count: 1, reason: 'allowlist' },
    ])
  })

  it('names a host on this machine with Seti reason and no Allow, audited once with its class', async () => {
    const task = await newTask()
    const machine = { host: 'localhost', port: 3006, reason: 'machine', class: 'loopback' } as const
    await noteRefusedHost(task.id, { ...machine, count: 1 }, appendMessage)
    await noteRefusedHost(task.id, { ...machine, count: 9 }, appendMessage)
    await noteRefusedHost(task.id, { host: 'localhost', port: 3006, count: 1 }, appendMessage)
    expect(await lines(task.id)).toEqual([
      {
        error: `Sandbox refused localhost:3006: ${MACHINE_REFUSAL}`,
        refused_host: 'localhost',
        refused_port: 3006,
        refused_count: 9,
        refused_reason: 'machine',
      },
    ])
    const audited = await auditEvents.page(auditQuery.parse({ kind: 'task.host_refused', limit: 200 }))
    expect(audited.events.filter((event) => event.subject_id === task.id).map((event) => event.detail)).toEqual([
      { title: task.title, host: 'localhost', port: 3006, reason: 'machine', class: 'loopback' },
    ])
    await expect(allowRefusedHost(task, { host: 'localhost', scope: 'agent' })).rejects.toThrow()
    expect(await allowedFor(task.id)).not.toContain('localhost:3006')
  })

  it('reports a refused host and port apart from the same host on another port', () => {
    const reports: [string, number][] = []
    const refused = refusalReporter<{ host: string; port: number }>(
      ({ host, port }, count) => reports.push([`${host}:${String(port)}`, count]),
      ({ host, port }) => `${host}:${String(port)}`,
    )
    refused({ host: 'db.example.com', port: 443 })
    refused({ host: 'db.example.com', port: 8443 })
    expect(reports).toEqual([
      ['db.example.com:443', 1],
      ['db.example.com:8443', 1],
    ])
  })

  it("lets only the user's Allow host apply, and only for a host the sandbox refused", async () => {
    const task = await newTask()
    expect((await allowHost(task, 'never.example.com')).status).toBe(404)
    await noteRefusedHost(task.id, { host: 'static.rust-lang.org', port: 443, count: 1 }, appendMessage)
    expect((await allowHost(task, 'static.rust-lang.org', EA_AUTH)).status).toBe(403)
    expect((await allowHost(task, '*.rust-lang.org')).status).toBe(400)
    expect((await allowHost(task, '<b>static.rust-lang.org</b>')).status).toBe(400)
    const input = { host: 'static.rust-lang.org' }
    await expect(asAgent({ ...task, seti_control: 'full' }, async () => allowRefusedHost(task, input))).rejects.toThrow(
      /Agents cannot/,
    )
    await expect(asMod({ id: 'sample', grants: [] }, async () => allowRefusedHost(task, input))).rejects.toThrow(
      /Mods cannot/,
    )
    expect(await allowedFor(task.id)).not.toContain('static.rust-lang.org:443')
    const allowed = await allowHost(task, 'static.rust-lang.org')
    expect(allowed.status).toBe(200)
    expect(await allowedFor(task.id)).toContain('static.rust-lang.org:443')
    expect((await allowHost(task, 'static.rust-lang.org')).status).toBe(409)
  })
})
