import { randomUUID } from 'node:crypto'
import type * as Sdk from '@anthropic-ai/claude-agent-sdk'
import {
  auditQuery,
  type PendingRequests,
  type PermissionRequest,
  type SetiControlLevel,
  type Task,
} from '@seti/shared'
import { describe, expect, it, vi } from 'vitest'
import { asAgent } from './access.js'
import { createApp } from './app.js'
import { answerChangeRequest } from './change-requests.js'
import { tasks } from './db.js'
import { approveKnowledge } from './knowledge-review.js'
import { answerPermission } from './permission-rules.js'
import { SETI_TOOLS } from './seti-tools/catalog.js'
import { toolsFor } from './seti-tools/levels.js'
import { callSetiTool } from './seti-tools/server.js'
import { auditEvents } from './store/audit.js'
import { changeRequests } from './store/change-requests.js'
import { knowledge } from './store/knowledge.js'
import { permissionRequests } from './store/permissions.js'
import { questions } from './store/questions.js'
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

const app = createApp()
const { sendRaw } = userApi(app)

async function newTask(level: SetiControlLevel = 'full'): Promise<Task> {
  const id = randomUUID()
  const fields = { title: `Requester ${id.slice(0, 8)}`, repo_id: null, cwd: '/tmp', worktree: false, pr_urls: [] }
  await tasks.insert({ id, ...fields, seti_control: level, sandbox: true })
  const task = await tasks.get(id)
  if (!task) {
    throw new Error('task was not stored')
  }
  return task
}

async function seed(task: Task) {
  const [question] = await questions.open([
    {
      id: randomUUID(),
      group_id: randomUUID(),
      task_id: task.id,
      subagent_id: null,
      tool_use_id: 'toolu_requests',
      position: 0,
      header: 'Checks',
      prompt: 'Which checks first?',
      kind: 'choice',
      multi: false,
      options: [
        { label: 'Lint', description: null },
        { label: 'Tests', description: null },
      ],
    },
  ])
  const access = await changeRequests.open({
    id: randomUUID(),
    task_id: task.id,
    change: { kind: 'allow_host', host: 'fixtures.example.com', port: 443 },
    reason: 'The tests download fixtures from there.',
    profile_id: 'default',
    expires_at: new Date(Date.now() + 60 * 60_000).toISOString(),
  })
  const plan = await permissionRequests.open({
    id: randomUUID(),
    task_id: task.id,
    tool_name: 'ExitPlanMode',
    kind: 'tool',
    summary: 'Approve the plan and start on it',
    input: JSON.stringify({ plan: 'Fix the bug' }),
    reason: null,
    suggestions: [],
    editable: false,
    timeout_minutes: 0,
  })
  const note = await knowledge.insert({
    id: randomUUID(),
    kind: 'gotcha',
    title: `Build first ${task.id.slice(0, 8)}`,
    body: 'Run pnpm build before pnpm e2e.',
    verify: 'pnpm build',
    sources: [],
    repo_id: null,
    proposer: 'agent',
    proposer_task_id: task.id,
    proposer_title: task.title,
    corrects_id: null,
  })
  if (question === undefined || access === undefined) {
    throw new Error('the requests were not stored')
  }
  return { question, access, plan, note }
}

const listed = async (res: Response) => {
  expect(res.status).toBe(200)
  return ((await res.json()) as { data: PendingRequests }).data
}

describe('GET /api/requests', () => {
  it('lists every kind of pending request for the user and the EA, of all agents or of one', async () => {
    const task = await newTask()
    const other = await newTask()
    const seeded = await seed(task)
    await seed(other)
    for (const auth of [USER_AUTH, EA_AUTH]) {
      const all = await listed(await sendRaw('GET', '/requests', undefined, auth))
      expect(all.questions.map((q) => q.id)).toContain(seeded.question.id)
      expect(all.access.find((r) => r.id === seeded.access.id)).toMatchObject({ task_title: task.title })
      expect(all.permissions.find((r) => r.id === seeded.plan.id)).toMatchObject({ task_title: task.title })
      expect(all.notes.map((n) => n.id)).toContain(seeded.note.id)
    }
    const mine = await listed(await sendRaw('GET', `/requests?task_id=${task.id}`, undefined, USER_AUTH))
    expect(mine.questions.map((q) => q.id)).toEqual([seeded.question.id])
    expect(mine.access.map((r) => r.id)).toEqual([seeded.access.id])
    expect(mine.permissions.map((r) => r.id)).toEqual([seeded.plan.id])
    expect(mine.notes.map((n) => n.id)).toEqual([seeded.note.id])
  })

  it('refuses a malformed agent id', async () => {
    expect((await sendRaw('GET', '/requests?task_id=../x', undefined, USER_AUTH)).status).toBe(400)
  })
})

describe('answering what the Requests panel lists stays the user', () => {
  it('gives the EA 403 on access, plans and notes, and leaves them pending', async () => {
    const task = await newTask()
    const { access, plan, note } = await seed(task)
    const tries = [
      sendRaw('POST', `/tasks/${task.id}/change-requests/${access.id}`, { decision: 'allow' }, EA_AUTH),
      sendRaw('POST', `/tasks/${task.id}/permission-requests/${plan.id}`, { decision: 'allow' }, EA_AUTH),
      sendRaw('POST', `/knowledge/${note.id}/approve`, {}, EA_AUTH),
    ]
    for (const res of await Promise.all(tries)) {
      expect(res.status).toBe(403)
    }
    const after = await listed(await sendRaw('GET', `/requests?task_id=${task.id}`, undefined, USER_AUTH))
    expect(after.access.map((r) => r.state)).toEqual(['pending'])
    expect(after.permissions.map((r) => r.state)).toEqual(['pending'])
    expect(after.notes.map((n) => n.status)).toEqual(['proposed'])
  })

  it('gives agents 403 on access, plans and notes, at Full Seti control too', async () => {
    const task = await newTask()
    const agent = await newTask('full')
    const { access, plan, note } = await seed(task)
    await expect(
      asAgent(agent, async () => answerChangeRequest(task, access.id, { decision: 'allow' })),
    ).rejects.toMatchObject({ status: 403 })
    await expect(
      asAgent(agent, async () => answerPermission(task, plan.id, { decision: 'allow' })),
    ).rejects.toMatchObject({ status: 403 })
    await expect(asAgent(agent, async () => approveKnowledge(note.id, {}))).rejects.toMatchObject({ status: 403 })
    expect((await changeRequests.get(access.id))?.state).toBe('pending')
  })

  it('audits an access Allow from the user as the user', async () => {
    const task = await newTask()
    const { access } = await seed(task)
    expect(
      (await sendRaw('POST', `/tasks/${task.id}/change-requests/${access.id}`, { decision: 'allow' }, USER_AUTH))
        .status,
    ).toBe(200)
    const [event] = (await auditEvents.page(auditQuery.parse({ kind: 'task.change_allowed', limit: 1 }))).events
    expect(event).toMatchObject({ actor: 'user', subject_id: task.id, detail: { request_id: access.id } })
  })
})

const searchSeti = () => {
  const found = SETI_TOOLS.find((tool) => tool.name === 'search_seti')
  if (found === undefined) {
    throw new Error('there is no search_seti seti tool')
  }
  return found
}

describe("agents' search_seti with requests", () => {
  const asAgentLists = async (callerId: string, args: object) => {
    const result = await callSetiTool(searchSeti(), callerId, args)
    expect(result.isError).toBeUndefined()
    return JSON.parse(result.content[0]?.text ?? '') as PendingRequests
  }

  it('lists what waits on the user with each call, for every agent or the one named, at Full', async () => {
    const caller = await newTask('full')
    const task = await newTask()
    const other = await newTask()
    const seeded = await seed(task)
    await seed(other)
    const all = await asAgentLists(caller.id, { requests: true })
    expect(all.permissions.find((r) => r.id === seeded.plan.id)).toMatchObject({
      task_title: task.title,
      input: JSON.stringify({ plan: 'Fix the bug' }),
      prs: [],
    })
    expect(all.access.find((r) => r.id === seeded.access.id)?.reason).toBe('The tests download fixtures from there.')
    const mine = await asAgentLists(caller.id, { requests: true, task: task.id })
    expect(mine.permissions.map((r) => r.id)).toEqual([seeded.plan.id])
    expect(mine.questions.map((q) => q.id)).toEqual([seeded.question.id])
    expect(toolsFor('self').map((tool) => tool.name)).not.toContain('search_seti')
  })
})

describe('the message a reply answers', () => {
  const replying = {
    kind: 'reply' as const,
    where: 'Launch plan',
    from: 'dana@example.com',
    fromHint: null,
    at: 'Mon, 1 Dec 2026',
    excerpt: 'Ready?',
    cut: false,
  }

  async function replyRequest(task: Task) {
    const action = { text: 'Reply to dana@example.com', title: null, quoted: false }
    const plain = { actions: [action], note: null, warn: false, quick: true, message: 'Yes', sends: true }
    return permissionRequests.open({
      id: randomUUID(),
      task_id: task.id,
      tool_name: 'mcp__gmail__reply',
      kind: 'tool',
      summary: 'reply',
      input: '{}',
      reason: null,
      suggestions: [],
      editable: false,
      timeout_minutes: 0,
      plain: { ...plain, edit: null, email: null, others: 0, steps: null, accounted: true, replying },
    })
  }

  const plainIn = async (res: Response, id: string) => {
    expect(res.status).toBe(200)
    const body = (await res.json()) as { data: PendingRequests | PermissionRequest[] }
    const rows = Array.isArray(body.data) ? body.data : body.data.permissions
    const found = rows.find((one) => one.id === id)
    expect(found, 'the request is listed').toBeDefined()
    return found?.plain
  }

  it("reaches only the user's views on every route that lists requests, never the EA", async () => {
    const task = await newTask()
    const request = await replyRequest(task)
    const routes = ['/requests', '/permissions/requests', `/tasks/${task.id}/permission-requests`]
    for (const route of routes) {
      expect((await plainIn(await sendRaw('GET', route, undefined, USER_AUTH), request.id))?.replying).toEqual(replying)
      const ea = await plainIn(await sendRaw('GET', route, undefined, EA_AUTH), request.id)
      expect(ea).toMatchObject({ message: 'Yes' })
      expect(ea?.replying, route).toBeUndefined()
    }
  })

  it('never reaches an agent through search_seti', async () => {
    const task = await newTask()
    const caller = await newTask('full')
    const request = await replyRequest(task)
    const result = await callSetiTool(searchSeti(), caller.id, { requests: true, task: task.id })
    expect(result.isError).toBeUndefined()
    const forAgent = JSON.parse(result.content[0]?.text ?? '') as PendingRequests
    const found = forAgent.permissions.find((one) => one.id === request.id)
    expect(found?.plain).toMatchObject({ message: 'Yes' })
    expect(found?.plain?.replying).toBeUndefined()
  })
})
