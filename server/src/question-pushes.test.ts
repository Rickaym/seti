import { randomUUID } from 'node:crypto'
import { DEFAULT_TIERS, type NotificationStatus, type TaskStatus } from '@seti/shared'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp } from './app.js'
import { tasks } from './db.js'
import { resetAttention } from './ea-attention.js'
import { browser, decrypt, subscription } from './fake-push.js'
import { notifyTurnEnd } from './notifications.js'
import { resetPresence } from './presence.js'
import { noteToldAtStart, reasonIsNews, restartQuestionPushes } from './question-pushes.js'
import { questions } from './store/questions.js'
import { turnOrigins } from './store/turn-origin.js'
import { refreshBlocked, setStall } from './task-blocked.js'
import { publish } from './task-events.js'
import { userApi } from './test-api.js'

const app = createApp()
const { sendRaw } = userApi(app)

let pushes: Buffer[] = []

beforeEach(() => {
  pushes = []
  resetAttention()
  resetPresence()
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    if (url.includes('/fcm/send/')) {
      pushes.push(Buffer.from(init.body as Uint8Array))
    }
    return Promise.resolve(new Response(null, { status: url.includes('/fcm/send/') ? 201 : 503 }))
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
    expect(decrypt(desk, pushes[0] ?? Buffer.alloc(0)).body).toBe('Asks a question: Deploy to staging?')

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
    expect(decrypt(desk, pushes[0] ?? Buffer.alloc(0)).body).toBe('Asks a question: Ship the release?')
  })
})
