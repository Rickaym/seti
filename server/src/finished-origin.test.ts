import { EA_AUTHOR, type ChannelInput, type NotificationStatus, type Task } from '@seti/shared'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp } from './app.js'
import { tasks } from './db.js'
import { retryLastPrompt } from './dropped-prompt.js'
import { resetAttention } from './ea-attention.js'
import { browser, decrypt, subscription, type Browser } from './fake-push.js'
import { deliverInputs, wakeTask } from './inputs.js'
import { resetPresence } from './presence.js'
import { endSession, runTurn } from './runner.js'
import { ensureMember } from './team.js'
import { userApi } from './test-api.js'
import { postAndSettle } from './test-team.js'
import { noteSetiContinue, noteUserPart } from './turn-origin.js'
import { waitIdle } from './wait-idle.js'

const FAIL = 'please fail'

const sdk = await vi.hoisted(async () => {
  const fakes = await import('./fake-sdk.js')
  const fake = new fakes.FakeSdk(async function* (current) {
    await Promise.resolve()
    yield fakes.fakeMessage('system', { subtype: 'init', session_id: 'origin', model: 'haiku' })
    yield fakes.fakeResult(current.text.includes('please fail'))
  })
  return { query: fake.query }
})

vi.mock('@anthropic-ai/claude-agent-sdk', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  query: sdk.query,
}))

const app = createApp()
const { sendRaw } = userApi(app)

interface Push {
  endpoint: string
  body: Buffer
}

let pushes: Push[] = []
const desk = browser()
const started: string[] = []

beforeEach(async () => {
  pushes = []
  resetAttention()
  resetPresence()
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    if (url.includes('/fcm/send/')) {
      pushes.push({ endpoint: url, body: Buffer.from(init.body as Uint8Array) })
    }
    return Promise.resolve(new Response(null, { status: url.includes('/fcm/send/') ? 201 : 503 }))
  })
  const body = { subscription: subscription(desk), label: desk.id }
  expect((await sendRaw('PUT', `/notifications/devices/${desk.id}`, body)).status).toBe(200)
})

afterEach(async () => {
  vi.unstubAllGlobals()
  const status = (await (await sendRaw('GET', '/notifications')).json()) as { data: NotificationStatus }
  for (const device of status.data.devices) {
    await sendRaw('DELETE', `/notifications/devices/${device.device_id}`)
  }
})

afterAll(async () => {
  for (const id of started) {
    await endSession(id)
  }
})

let count = 0

async function newAgent(): Promise<Task> {
  const id = `origin-task-${String(++count)}`
  await tasks.insert({ id, title: `Origin ${String(count)}`, repo_id: null, cwd: '/tmp', worktree: false, pr_urls: [] })
  await ensureMember({ id, title: `Origin ${String(count)}` })
  started.push(id)
  const task = await tasks.get(id)
  if (task === undefined) {
    throw new Error('task was not stored')
  }
  return task
}

async function storedOrigin(id: string) {
  return (await tasks.get(id))?.turn_origin
}

/** Waits for the turn a cause starts to end, and a little longer for a push that would follow. */
async function settled(id: string, pushed: number): Promise<void> {
  await waitIdle(id)
  await vi.waitFor(() => {
    expect(pushes.length).toBeGreaterThanOrEqual(pushed)
  })
  await new Promise((resolve) => setTimeout(resolve, 200))
}

const kinds = (b: Browser) => pushes.map((push) => decrypt(b, push.body).kind)

async function userMessage(task: Task, prompt = 'go'): Promise<void> {
  expect((await sendRaw('POST', `/tasks/${task.id}/messages`, { prompt })).status).toBe(200)
}

async function agentMessage(task: Task, text = 'Your branch is rebased'): Promise<void> {
  const sender = await newAgent()
  const { handle } = await ensureMember(task)
  await postAndSettle({ kind: 'task', taskId: sender.id }, text, { to: handle })
}

let event = 0

async function channelEvent(task: Task, title = 'Deploy went out', handOver = wakeTask): Promise<void> {
  const input: ChannelInput = {
    source: 'channel',
    kind: 'deploy',
    channel: 'Deploys',
    channel_id: 'hook-origin',
    event_id: ++event,
    severity: 'info',
    subject: 'ci',
    title,
    body: '',
    url: null,
    received_at: new Date().toISOString(),
  }
  await deliverInputs(task.id, [input])
  expect(await handOver(task.id)).toBe(true)
}

/** The user's Hand over on the agent's waiting updates. */
const userHandsOver = async (taskId: string) => (await sendRaw('POST', `/tasks/${taskId}/inputs/deliver`)).ok

describe('Finished pushes follow who started the turn', () => {
  it('pushes a finished turn the user started', async () => {
    const task = await newAgent()
    await userMessage(task)
    await settled(task.id, 1)
    expect(kinds(desk)).toEqual(['finished'])
    expect(await storedOrigin(task.id)).toBe('user')
  })

  it("stays silent for a turn another agent's message started", async () => {
    const task = await newAgent()
    await agentMessage(task)
    await settled(task.id, 0)
    expect(pushes).toEqual([])
    expect(await storedOrigin(task.id)).toBe('updates')
  })

  it('stays silent for a turn a channel event started', async () => {
    const task = await newAgent()
    await channelEvent(task)
    await settled(task.id, 0)
    expect(pushes).toEqual([])
    expect(await storedOrigin(task.id)).toBe('updates')
  })

  it('pushes a turn the user started by handing the waiting updates over', async () => {
    const task = await newAgent()
    await channelEvent(task, 'Deploy went out', userHandsOver)
    await settled(task.id, 1)
    expect(kinds(desk)).toEqual(['finished'])
    expect(await storedOrigin(task.id)).toBe('user')
  })

  it("stays silent for Seti's automatic continue after a usage limit, a user retry notifying", async () => {
    const task = await newAgent()
    await userMessage(task)
    await settled(task.id, 1)
    noteSetiContinue(task.id)
    await retryLastPrompt(task.id)
    await settled(task.id, 1)
    expect(await storedOrigin(task.id)).toBe('seti')
    expect((await sendRaw('POST', `/tasks/${task.id}/retry`, {})).status).toBe(200)
    await settled(task.id, 2)
    expect(kinds(desk)).toEqual(['finished', 'finished'])
    expect(await storedOrigin(task.id)).toBe('user')
  })

  it('stays silent for a turn the EA started', async () => {
    const task = await newAgent()
    await runTurn(task.id, 'Look at the flaky test', { from: EA_AUTHOR })
    await settled(task.id, 0)
    expect(pushes).toEqual([])
    expect(await storedOrigin(task.id)).toBe('ea')
  })

  it("pushes a turn another agent started once the user answered it, the user's part winning", async () => {
    const task = await newAgent()
    noteUserPart(task.id)
    await agentMessage(task)
    await settled(task.id, 1)
    expect(kinds(desk)).toEqual(['finished'])
    expect(await storedOrigin(task.id)).toBe('user')
  })

  it('still pushes needs you whatever started the turn', async () => {
    const byAgent = await newAgent()
    await agentMessage(byAgent, FAIL)
    await settled(byAgent.id, 1)
    const byChannel = await newAgent()
    await channelEvent(byChannel, FAIL)
    await settled(byChannel.id, 2)
    const byEa = await newAgent()
    await runTurn(byEa.id, FAIL, { from: EA_AUTHOR })
    await settled(byEa.id, 3)
    const byUser = await newAgent()
    await userMessage(byUser, FAIL)
    await settled(byUser.id, 4)
    expect(kinds(desk)).toEqual(['needs_you', 'needs_you', 'needs_you', 'needs_you'])
  })
})
