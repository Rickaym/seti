import { randomUUID } from 'node:crypto'
import type { CanUseTool, PermissionResult } from '@anthropic-ai/claude-agent-sdk'
import {
  type AuditKind,
  DEFAULT_AWAY_MESSAGE,
  isClaudeRow,
  type AwayState,
  type PermissionPolicy,
  type PermissionRequest,
  type RequestAcks,
  type Task,
} from '@seti/shared'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { asAgent } from './access.js'
import { createApp } from './app.js'
import { setAway } from './away.js'
import { messages, tasks } from './db.js'
import { callHash, grantOnce } from './permission-grants.js'
import { endSession, runTurn } from './runner.js'
import { auditEvents } from './store/audit.js'
import { taskInputs } from './store/inputs.js'
import { questions } from './store/questions.js'
import { EA_AUTH, USER_AUTH } from './test-auth.js'
import { waitIdle } from './wait-idle.js'

/** A turn asks what its prompt names: `bash <command>` runs it, `ask <text>` asks a question. */
const sdk = await vi.hoisted(async () => {
  const { FakeSdk, fakeAssistant, fakeResult } = await import('./fake-sdk.js')
  const questionInput = (text: string) => ({
    questions: [{ question: text, header: 'Ship', options: [{ label: 'Yes' }, { label: 'No' }], multiSelect: false }],
  })
  const ask = async (canUseTool: CanUseTool, text: string, signal: AbortSignal): Promise<PermissionResult | null> => {
    const [verb = '', ...rest] = text.split(' ')
    if (verb !== 'bash' && verb !== 'ask') {
      return null
    }
    const tool = verb === 'ask' ? 'AskUserQuestion' : 'Bash'
    const input = verb === 'ask' ? questionInput(rest.join(' ')) : { command: rest.join(' ') }
    return canUseTool(tool, input, { signal, toolUseID: `toolu_${verb}`, requestId: 'req_1', suggestions: [] })
  }
  const hold: { release: () => void; held: Promise<void> } = { release: () => undefined, held: Promise.resolve() }
  const fake = new FakeSdk(async function* (turn) {
    if (turn.text === 'wait') {
      await hold.held
    }
    const { canUseTool } = turn.session.options
    const result = canUseTool === undefined ? null : await ask(canUseTool, turn.text, turn.signal)
    yield fakeAssistant(JSON.stringify(result))
    yield fakeResult()
  })
  /** Holds the next `wait` turn running until the test releases it. */
  const holdNext = () => {
    hold.held = new Promise<void>((resolve) => {
      hold.release = resolve
    })
    return () => {
      hold.release()
    }
  }
  return { fake, query: fake.query, holdNext }
})

vi.mock('@anthropic-ai/claude-agent-sdk', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  query: sdk.query,
}))

const app = createApp()
const headers = { host: 'localhost', ...USER_AUTH, 'content-type': 'application/json' }
const created: string[] = []

async function newTask(): Promise<Task> {
  const id = `away-${randomUUID().slice(0, 8)}`
  await tasks.insert({ id, title: id, repo_id: null, cwd: '/tmp', worktree: false, pr_urls: [] })
  created.push(id)
  const task = await tasks.get(id)
  if (task === undefined) {
    throw new Error('no task')
  }
  return task
}

async function call<T>(method: string, path: string, body?: unknown, auth: object = USER_AUTH): Promise<T> {
  const res = await app.request(`/api${path}`, {
    method,
    headers: { ...headers, ...auth },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  const json = (await res.json()) as { data: T; error?: { detail: string } }
  if (res.status !== 200) {
    throw new Error(`${String(res.status)} ${json.error?.detail ?? ''}`)
  }
  return json.data
}

const turnOn = async (body: object = {}) => call<AwayState>('PUT', '/notifications/away', { on: true, ...body })
const turnOff = async () => call<AwayState>('PUT', '/notifications/away', { on: false })
const requestsOf = async (taskId: string) => call<PermissionRequest[]>('GET', `/tasks/${taskId}/permission-requests`)
const rules = async () => (await call<PermissionPolicy>('GET', '/permissions')).rules
const acksOf = async (taskId: string) => (await call<RequestAcks>('GET', `/requests/acks?task_id=${taskId}`)).acks

/** What the agent's tool call got: its answer's behaviour, message and input. */
async function reply(taskId: string): Promise<PermissionResult> {
  await waitIdle(taskId)
  const rows = (await messages.page(taskId, 50)).messages
  const texts = rows.flatMap((row) =>
    isClaudeRow(row) && row.payload.type === 'assistant' ? row.payload.message.content : [],
  )
  const last = texts.at(-1)
  return JSON.parse(last?.type === 'text' ? last.text : '{}') as PermissionResult
}

const notes = async (taskId: string) =>
  (await messages.page(taskId, 50)).messages.flatMap((row) =>
    row.kind === 'seti' && row.payload.away !== undefined ? [row.payload] : [],
  )

const backUpdates = async (taskId: string) =>
  (await messages.page(taskId, 50)).messages.flatMap((row) =>
    row.kind === 'input' && row.payload.source === 'seti' && row.payload.kind === 'back' ? [row.payload] : [],
  )

const lastAudit = async (kind: AuditKind) => {
  await auditEvents.settled()
  return auditEvents.latest(kind)
}

afterEach(async () => {
  await setAway({ on: false })
})

afterAll(async () => {
  for (const id of created) {
    await endSession(id)
  }
})

describe('Away', () => {
  it('denies a held call at once with the away words, opens no request and keeps the rules', async () => {
    const task = await newTask()
    const before = await rules()
    await turnOn()
    await runTurn(task.id, 'bash make deploy')
    const result = await reply(task.id)
    expect(result).toEqual({
      behavior: 'deny',
      message: `[Away] ${DEFAULT_AWAY_MESSAGE}`,
    })
    expect(await requestsOf(task.id)).toEqual([])
    expect((await tasks.get(task.id))?.blocked).toBeNull()
    expect(await rules()).toEqual(before)
    const audited = await lastAudit('task.away_answered')
    expect(audited).toMatchObject({ actor: 'system', subject_id: task.id })
    expect(audited?.detail).toMatchObject({ outcome: 'denied', reason: 'away', what: 'Bash: make deploy' })
    await vi.waitFor(async () => {
      expect(await notes(task.id)).toEqual([{ error: 'Away denied: Bash: make deploy', away: 'denied' }])
    })
    expect(await acksOf(task.id)).toMatchObject([{ reason: 'away', outcome: 'denied', what: 'Bash: make deploy' }])
  })

  it('answers a question with the away words, as Away and never as a pick', async () => {
    const task = await newTask()
    await turnOn()
    await call('PUT', '/notifications/away', { message: 'Back at five.' })
    await runTurn(task.id, 'ask Ship it now?')
    const result = await reply(task.id)
    const text = '[Away] Back at five.'
    expect(result).toMatchObject({ behavior: 'allow', updatedInput: { answers: { 'Ship it now?': text } } })
    const [question] = await questions.forTask(task.id)
    expect(question).toMatchObject({ status: 'answered', answered_by: 'away', answer: { selected: [], other: text } })
    expect((await tasks.get(task.id))?.blocked).toBeNull()
    expect(await acksOf(task.id)).toMatchObject([
      { reason: 'away', outcome: 'answered', what: '1 question: Ship it now?' },
    ])
    await call('PUT', '/notifications/away', { message: '' })
  })

  it('denies a request that already waits when Away turns on', async () => {
    const task = await newTask()
    await runTurn(task.id, 'bash make release')
    await vi.waitFor(async () => {
      expect((await requestsOf(task.id)).map((request) => request.state)).toEqual(['pending'])
    })
    await turnOn()
    const result = await reply(task.id)
    expect(result.behavior).toBe('deny')
    expect(result.behavior === 'deny' ? result.message : '').toContain('[Away] ')
    expect((await requestsOf(task.id)).map((request) => request.state)).toEqual(['denied'])
    expect((await tasks.get(task.id))?.blocked).toBeNull()
  })

  it('answers the same ask once, then tells the agent plainly not to retry, and counts the rest', async () => {
    const task = await newTask()
    await turnOn()
    for (let n = 0; n < 4; n += 1) {
      await runTurn(task.id, 'bash make deploy')
      await reply(task.id)
    }
    const last = await reply(task.id)
    expect(last.behavior === 'deny' ? last.message : '').toContain('Do not ask again until the user is back')
    await turnOff()
    expect(await acksOf(task.id)).toMatchObject([{ outcome: 'denied', what: 'Bash: make deploy', count: 4 }])
    expect(await notes(task.id)).toHaveLength(1)
  })

  it('in Flow allows a low-stakes call once, holds the rest and adds no rule', async () => {
    const task = await newTask()
    const before = await rules()
    await call('PUT', '/notifications/away', { mode: 'flow' })
    await turnOn()
    await runTurn(task.id, 'bash git status')
    expect(await reply(task.id)).toMatchObject({ behavior: 'allow' })
    await runTurn(task.id, 'bash make deploy')
    expect(await reply(task.id)).toEqual({
      behavior: 'deny',
      message: `[Away; only low-stakes calls run] ${DEFAULT_AWAY_MESSAGE}`,
    })
    expect(await requestsOf(task.id)).toEqual([])
    expect(await rules()).toEqual(before)
    expect((await acksOf(task.id)).map((ack) => ack.outcome).toSorted((a, b) => a.localeCompare(b))).toEqual([
      'allowed',
      'denied',
    ])
    await call('PUT', '/notifications/away', { mode: 'hold' })
  })

  it("keeps the user's own earlier Allow: a granted call still runs while away", async () => {
    const task = await newTask()
    grantOnce(task.id, callHash('Bash', { command: 'make test' }))
    await turnOn()
    await runTurn(task.id, 'bash make test')
    expect(await reply(task.id)).toMatchObject({ behavior: 'allow' })
  })

  it('tells each agent once that the user is back, with what Away answered', async () => {
    const task = await newTask()
    const quiet = await newTask()
    await turnOn()
    await runTurn(task.id, 'bash make deploy')
    await reply(task.id)
    const back = await turnOff()
    expect(back).toMatchObject({ on: false, since: null })
    await vi.waitFor(async () => {
      const [update] = await backUpdates(task.id)
      expect(update?.title).toBe('The user is back')
      expect(update?.body).toBe(
        'Away answered for the user:\n- Denied: Bash: make deploy\n' +
          'Ask again if you still need it; a change request still waiting needs no new ask.',
      )
    })
    expect(await backUpdates(quiet.id)).toEqual([])
    await turnOn()
    await turnOff()
    expect(await backUpdates(task.id)).toHaveLength(1)
  })

  it('tells an agent that is mid-turn as Away turns off, in that turn, without losing it', async () => {
    const task = await newTask()
    await turnOn()
    await runTurn(task.id, 'bash make deploy')
    await reply(task.id)
    const release = sdk.holdNext()
    await runTurn(task.id, 'wait')
    await vi.waitFor(async () => {
      expect((await tasks.get(task.id))?.status).toBe('running')
    })
    await turnOff()
    release()
    await waitIdle(task.id)
    await vi.waitFor(async () => {
      expect((await backUpdates(task.id)).map((update) => update.title)).toEqual(['The user is back'])
      expect(await taskInputs.pending(task.id, 10)).toEqual([])
    })
  })

  it('turns itself off at the chosen time and welcomes the user back', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    try {
      const on = await turnOn({ hours: 1 })
      expect(Date.parse(on.until ?? '') - Date.parse(on.since ?? '')).toBe(3_600_000)
      await vi.advanceTimersByTimeAsync(3_600_000)
      await vi.waitFor(async () => {
        expect(await lastAudit('system.away_changed')).toMatchObject({ actor: 'system', detail: { on: false } })
      })
      expect((await call<AwayState>('GET', '/notifications/away')).on).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it('lets the EA switch it on the user word, and refuses agents', async () => {
    const task = await newTask()
    expect((await call<AwayState>('PUT', '/notifications/away', { on: true }, EA_AUTH)).on).toBe(true)
    expect((await lastAudit('system.away_changed'))?.detail).toMatchObject({ via: 'ea', on: true })
    const agent = { ...task, seti_control: 'full' as const }
    await expect(asAgent(agent, async () => setAway({ on: false }))).rejects.toThrow(/Away/)
    expect((await call<AwayState>('GET', '/notifications/away')).on).toBe(true)
  })
})
