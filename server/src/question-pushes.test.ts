import { randomUUID } from 'node:crypto'
import { DEFAULT_TIERS, type NotificationStatus, type TaskStatus } from '@seti/shared'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp } from './app.js'
import { sql, tasks } from './db.js'
import { reconcileDecisions } from './decision-push.js'
import { resetAttention } from './ea-attention.js'
import { browser, decrypt, subscription } from './fake-push.js'
import { notifyTurnEnd } from './notifications.js'
import { recordFocus, resetPresence } from './presence.js'
import { noteToldAtStart, reasonIsNews, restartQuestionPushes } from './question-pushes.js'
import { questions } from './store/questions.js'
import { turnOrigins } from './store/turn-origin.js'
import { refreshBlocked, setStall } from './task-blocked.js'
import { publish } from './task-events.js'
import { userApi } from './test-api.js'

const app = createApp()
const { sendRaw } = userApi(app)

let provider = 201
let pushes: Buffer[] = []

beforeEach(() => {
  provider = 201
  pushes = []
  resetAttention()
  resetPresence()
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    if (url.includes('/fcm/send/')) {
      pushes.push(Buffer.from(init.body as Uint8Array))
    }
    return Promise.resolve(new Response(null, { status: url.includes('/fcm/send/') ? provider : 503 }))
  })
})

afterEach(async () => {
  vi.unstubAllGlobals()
  await sendRaw('PUT', '/notifications/settings', DEFAULT_TIERS)
  const status = (await (await sendRaw('GET', '/notifications')).json()) as { data: NotificationStatus }
  for (const device of status.data.devices) {
    await sendRaw('DELETE', `/notifications/devices/${device.device_id}`)
  }
})

let count = 0

async function newTask(status: TaskStatus = 'idle'): Promise<string> {
  count += 1
  const id = `question-push-${String(count)}`
  await tasks.insert({ id, title: id, repo_id: null, cwd: '/tmp', worktree: false, pr_urls: [] })
  await tasks.setStatus(id, status, null)
  return id
}

/** A muted agent, so only the test asks whether its reason is news. */
async function mutedTask(status: TaskStatus = 'idle'): Promise<string> {
  const id = await newTask(status)
  await tasks.setNotificationsMuted(id, true)
  return id
}

async function openGroup(taskId: string, prompt: string): Promise<string> {
  const groupId = randomUUID()
  await questions.open([
    {
      id: randomUUID(),
      group_id: groupId,
      task_id: taskId,
      subagent_id: null,
      tool_use_id: `ask_question:${groupId}`,
      position: 0,
      header: prompt.split(' ')[0] ?? prompt,
      prompt,
      kind: 'yes_no',
      multi: false,
      options: [
        { label: 'Yes', description: null },
        { label: 'No', description: null },
      ],
    },
  ])
  return groupId
}

async function taskOf(id: string) {
  const task = await tasks.get(id)
  if (task === undefined) {
    throw new Error('no task')
  }
  return task
}

/** Wakes the agent and lets its turn end again with its questions still open. */
async function wakeAndRest(id: string): Promise<void> {
  for (const status of ['running', 'idle'] as const) {
    await tasks.setStatus(id, status, null)
    publish(id, { type: 'status', status })
    await vi.waitFor(async () => {
      expect((await taskOf(id)).blocked === null).toBe(status === 'running')
    })
  }
}

const settled = async () => new Promise((resolve) => setTimeout(resolve, 200))

describe('whether a needs-you push about questions is news', () => {
  it('is news once per group', async () => {
    const id = await mutedTask()
    await openGroup(id, 'Deploy to staging?')
    await refreshBlocked(id)
    expect(await reasonIsNews(await taskOf(id))).toBe(true)
    expect(await reasonIsNews(await taskOf(id))).toBe(false)
    await openGroup(id, 'Tag the release?')
    await refreshBlocked(id)
    expect(await reasonIsNews(await taskOf(id))).toBe(true)
    expect(await reasonIsNews(await taskOf(id))).toBe(false)
  })

  it('leaves other reasons and failed turns to the push rules of their own', async () => {
    const id = await mutedTask('running')
    await setStall(id, 'silent', 'No output for 25 min while running')
    expect(await reasonIsNews(await taskOf(id))).toBe(true)
    expect(await reasonIsNews(await taskOf(id))).toBe(true)
    await setStall(id, 'silent', null)
    await tasks.setStatus(id, 'error', null)
    await openGroup(id, 'Retry the build?')
    await refreshBlocked(id)
    expect(await reasonIsNews(await taskOf(id))).toBe(true)
    expect(await reasonIsNews(await taskOf(id))).toBe(true)
  })

  it('counts a group behind the line a restart left as pushed, and a later one as news', async () => {
    const id = await mutedTask()
    await openGroup(id, 'Deploy to staging?')
    await refreshBlocked(id)
    restartQuestionPushes()
    await noteToldAtStart()
    expect(await reasonIsNews(await taskOf(id))).toBe(false)
    await openGroup(id, 'Tag the release?')
    await refreshBlocked(id)
    expect(await reasonIsNews(await taskOf(id))).toBe(true)
  })

  it('still pushes for a group a working agent asked before a restart, once its turn ends on it', async () => {
    const id = await mutedTask('running')
    await openGroup(id, 'Deploy to staging?')
    expect(await refreshBlocked(id)).toBeNull()
    restartQuestionPushes()
    await noteToldAtStart()
    await tasks.setStatus(id, 'idle', null)
    expect(await refreshBlocked(id)).toBe('Asks a question: Deploy to staging?')
    expect(await reasonIsNews(await taskOf(id))).toBe(true)
    expect(await reasonIsNews(await taskOf(id))).toBe(false)
  })
})

describe('needs-you pushes for questions', () => {
  it('push once when the agent enters Needs you for a group, not on later refreshes or restarts', async () => {
    const desk = browser()
    const device = { subscription: subscription(desk), label: desk.id }
    expect((await sendRaw('PUT', `/notifications/devices/${desk.id}`, device)).status).toBe(200)
    const id = await newTask()
    await openGroup(id, 'Deploy to staging?')
    await refreshBlocked(id)
    await vi.waitFor(() => {
      expect(pushes).toHaveLength(1)
    })
    expect(decrypt(desk, pushes[0] ?? Buffer.alloc(0)).body).toBe('Review a request in SETI')

    await refreshBlocked(id)
    await wakeAndRest(id)
    await settled()
    expect(pushes).toHaveLength(1)

    restartQuestionPushes()
    await noteToldAtStart()
    await wakeAndRest(id)
    await settled()
    expect(pushes).toHaveLength(1)

    await openGroup(id, 'Tag the release?')
    await refreshBlocked(id)
    await vi.waitFor(() => {
      expect(pushes).toHaveLength(2)
    })
  })

  it('push once, as needing the user, when a turn the user started ends on an open ask_question, whatever runs first', async () => {
    const desk = browser()
    const device = { subscription: subscription(desk), label: desk.id }
    expect((await sendRaw('PUT', `/notifications/devices/${desk.id}`, device)).status).toBe(200)
    const id = await newTask('running')
    await openGroup(id, 'Ship the release?')
    expect(await refreshBlocked(id)).toBeNull()
    await turnOrigins.record(id, 'user')
    await tasks.setStatus(id, 'idle', null)
    notifyTurnEnd(id, 'idle')
    await vi.waitFor(() => {
      expect(pushes).toHaveLength(1)
    })
    await settled()
    expect(pushes).toHaveLength(1)
    expect(decrypt(desk, pushes[0] ?? Buffer.alloc(0)).body).toBe('Review a request in SETI')
  })
})

async function enroll() {
  const desk = browser()
  expect(
    (await sendRaw('PUT', `/notifications/devices/${desk.id}`, { subscription: subscription(desk), label: desk.id }))
      .status,
  ).toBe(200)
  return desk
}

describe('persistent decision delivery', () => {
  it('delays on unrelated focus, gives identical questions distinct private links, records a tap and never repeats acceptance', async () => {
    const desk = await enroll()
    const id = await newTask()
    await openGroup(id, 'Private one?')
    await openGroup(id, 'Private one?')
    const at = Date.now()
    recordFocus({ device_id: desk.id, agents: [], active: true }, at)
    await reconcileDecisions(at)
    await reconcileDecisions(at + 19999)
    expect(pushes).toHaveLength(0)
    await Promise.all([reconcileDecisions(at + 20000), reconcileDecisions(at + 20000)])
    await reconcileDecisions(at + 120000)
    expect(pushes).toHaveLength(2)
    const messages = pushes.map((data) => decrypt(desk, data))
    expect(new Set(messages.map((m) => m.tag)).size).toBe(2)
    expect(JSON.stringify(messages)).not.toContain('Private')
    const tag = messages[0]?.tag ?? ''
    expect(messages[0]).toMatchObject({ title: 'SETI needs you', url: `/#requests/${tag}` })
    expect(
      (await sendRaw('POST', '/notifications/requests/seen', { tag, opened: true, device_id: desk.id })).status,
    ).toBe(204)
    expect(
      await sql`SELECT tag FROM decision_push WHERE tag=${tag} AND accepted_at IS NOT NULL AND opened_at IS NOT NULL`,
    ).toHaveLength(1)
  })
  it('stops pending sends once seen or resolved and respects device opt out', async () => {
    const desk = await enroll()
    const id = await newTask()
    await openGroup(id, 'Visible?')
    const group = await openGroup(id, 'Answered?')
    const at = Date.now()
    recordFocus({ device_id: desk.id, agents: [], active: true }, at)
    await reconcileDecisions(at)
    await questions.expireGroup(group)
    const rows = await sql<{ tag: string }[]>`SELECT tag FROM decision_push WHERE device_id=${desk.id}`
    expect(rows).toHaveLength(2)
    for (const row of rows) {
      expect((await sendRaw('POST', '/notifications/requests/seen', row)).status).toBe(204)
    }
    await reconcileDecisions(at + 21000)
    expect(
      await sql`SELECT tag FROM decision_push WHERE device_id=${desk.id} AND resolved_at IS NOT NULL`,
    ).toHaveLength(1)
    await sendRaw('PUT', `/notifications/devices/${desk.id}/scope`, { requests: false })
    await openGroup(id, 'Opted out?')
    await reconcileDecisions(at + 120000)
    expect(pushes).toHaveLength(0)
  })
  it('retries transient errors only while pending and eligible', async () => {
    const desk = await enroll()
    const id = await newTask()
    await openGroup(id, 'Retry?')
    const at = Date.now()
    provider = 503
    await reconcileDecisions(at)
    expect(pushes).toHaveLength(1)
    expect(
      await sql`SELECT tag FROM decision_push WHERE device_id=${desk.id} AND accepted_at IS NOT NULL`,
    ).toHaveLength(0)
    provider = 201
    await reconcileDecisions(at + 29000)
    expect(pushes).toHaveLength(1)
    await reconcileDecisions(at + 31000)
    expect(pushes).toHaveLength(2)
    expect(
      await sql`SELECT tag FROM decision_push WHERE device_id=${desk.id} AND accepted_at IS NOT NULL`,
    ).toHaveLength(1)
  })
})
