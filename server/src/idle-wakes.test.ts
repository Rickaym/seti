import fs from 'node:fs'
import type { ChannelInput, ClaudeMessage, PrInput, TaskInput } from '@seti/shared'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp } from './app.js'
import { messages, tasks } from './db.js'
import { fakeAssistant, fakeMessage, fakeResult } from './fake-sdk.js'
import { countWake, IDLE_WAKES } from './idle-wakes.js'
import { deliverInputs, wakeTask, wakeWaiting } from './inputs.js'
import { appendMessage } from './runner.js'
import { userApi } from './test-api.js'
import { waitIdle } from './wait-idle.js'

const scratch = await vi.hoisted(async () => {
  const { mkdtempSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const nodePath = await import('node:path')
  const root = mkdtempSync(nodePath.join(tmpdir(), 'seti-idle-wakes-test-'))
  process.env.SETI_HOME = nodePath.join(root, 'seti')
  process.env.SETI_CLAUDE_HOME = nodePath.join(root, 'claude')
  return root
})

type Message = ReturnType<typeof fakeMessage>

/** Each turn plays the messages of `turn` and ends. */
const sdk = await vi.hoisted(async () => {
  const { FakeSdk } = await import('./fake-sdk.js')
  const state = { prompts: [] as string[], turn: (): Message[] => [] }
  const fake = new FakeSdk(function* ({ text }) {
    state.prompts.push(text)
    yield* state.turn()
  })
  return { state, query: fake.query }
})

vi.mock('@anthropic-ai/claude-agent-sdk', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  query: sdk.query,
}))

const app = createApp()
const { sendRaw } = userApi(app, { prefix: '/api/tasks' })
const { first, growth } = IDLE_WAKES
const NOTE = 'channel events started needed nothing'

const call = (name: string, input: Record<string, unknown>) =>
  fakeMessage('assistant', {
    parent_tool_use_id: null,
    message: { content: [{ type: 'tool_use', id: 'toolu_1', name, input }] },
  })

const looked = () => [call('Bash', { command: 'git status' }), fakeAssistant('Nothing to do.'), fakeResult()]
const worked = () => [call('Write', { file_path: 'a.md', content: 'a' }), fakeAssistant('Fixed.'), fakeResult()]

let count = 0

const heartbeat = (): ChannelInput => ({
  source: 'channel',
  kind: 'reminder',
  channel: 'Heartbeat',
  channel_id: 'reminder-heartbeat',
  event_id: ++count,
  severity: 'info',
  subject: 'Heartbeat',
  title: 'Look at the queue',
  body: '',
  url: null,
  received_at: new Date().toISOString(),
})

const passed: PrInput = {
  source: 'pr',
  kind: 'ci_passed',
  subject: 'acme/web#7',
  title: 'CI passed on acme/web#7',
  body: '',
  url: null,
}

async function newTask(): Promise<string> {
  const id = `idle-wakes-${String(++count)}`
  await tasks.insert({ id, title: id, repo_id: null, cwd: scratch, worktree: false, pr_urls: [] })
  await tasks.setInputMode(id, 'wake')
  return id
}

/** Wakes the agent for one update and returns the prompt it read. */
async function wake(taskId: string, input: TaskInput = heartbeat()): Promise<string> {
  await appendMessage(taskId, { kind: 'input', payload: input })
  expect(await wakeTask(taskId)).toBe(true)
  await waitIdle(taskId)
  return sdk.state.prompts.at(-1) ?? ''
}

async function idleWakes(taskId: string, times: number): Promise<void> {
  for (let i = 0; i < times; i += 1) {
    expect(await wake(taskId)).not.toContain(NOTE)
  }
}

/** Stores a wake of an earlier process with its streak, and the turn it led to. */
async function stored(taskId: string, streak: number, turn: readonly Message[]): Promise<void> {
  const payload = { text: '', auto: true, inputs: 1, idle_streak: streak }
  await messages.insert(taskId, { kind: 'prompt', payload }, [])
  for (const message of turn) {
    await messages.insert(taskId, { kind: 'sdk', payload: message as unknown as ClaudeMessage }, [])
  }
}

beforeEach(() => {
  sdk.state.prompts.length = 0
  sdk.state.turn = looked
})

afterAll(() => {
  fs.rmSync(scratch, { recursive: true, force: true })
})

describe('wakes that needed nothing', () => {
  it('tell the agent once after several in a row, and not again on the next wake', async () => {
    const id = await newTask()
    await idleWakes(id, first)
    const told = await wake(id)
    expect(told).toContain(`Your last ${String(first)} turns that ${NOTE}`)
    expect(told).toContain('Look at the queue')
    await idleWakes(id, 2)
  })

  it('tell the agent again only once the streak has grown several times over', async () => {
    const id = await newTask()
    const again = first * growth
    const told: number[] = []
    for (let streak = first; streak <= again * growth; streak += 1) {
      await stored(id, streak, looked())
      if ((await countWake(id, 1)).note !== null) {
        told.push(streak)
      }
    }
    expect(told).toEqual([first, again, again * growth])
  })

  it('start again after a wake that led to work', async () => {
    const id = await newTask()
    await idleWakes(id, first - 1)
    sdk.state.turn = worked
    await wake(id)
    sdk.state.turn = looked
    await idleWakes(id, first)
    expect(await wake(id)).toContain(NOTE)
  })

  it('start again after a message from the user', async () => {
    const id = await newTask()
    await idleWakes(id, first)
    expect((await sendRaw('POST', `/${id}/messages`, { prompt: 'how is it going?' })).status).toBe(200)
    await waitIdle(id)
    await idleWakes(id, first)
    expect(await wake(id)).toContain(NOTE)
  })

  it('go on counting across a restart, from what is stored', async () => {
    const id = await newTask()
    await stored(id, first, looked())
    await appendMessage(id, { kind: 'input', payload: heartbeat() })
    await wakeWaiting()
    await waitIdle(id)
    expect(sdk.state.prompts.filter((text) => text.includes(NOTE))).toHaveLength(1)
    expect(await wake(id)).not.toContain(NOTE)
  })

  it('leave the count to channels: a pull request update always arrives, without the note', async () => {
    const id = await newTask()
    await idleWakes(id, first - 1)
    expect(await wake(id, passed)).toContain('CI passed on acme/web#7')
    await idleWakes(id, 1)
    const news = await wake(id, passed)
    expect(news).toContain('CI passed on acme/web#7')
    expect(news).not.toContain(NOTE)
    expect(await wake(id)).toContain(NOTE)
  })

  it('start again when a pull request update led to work', async () => {
    const id = await newTask()
    await idleWakes(id, first)
    sdk.state.turn = worked
    await wake(id, passed)
    sdk.state.turn = looked
    await idleWakes(id, first)
  })

  it('count one wake for updates of several sources that come together', async () => {
    const id = await newTask()
    await stored(id, first, looked())
    await deliverInputs(id, [passed, heartbeat()])
    expect(await wakeTask(id)).toBe(true)
    await waitIdle(id)
    expect(sdk.state.prompts.at(-1)).toContain('CI passed on acme/web#7')
    expect(sdk.state.prompts.at(-1)).toContain(NOTE)
    expect(await countWake(id, 1)).toEqual({ streak: first + 2, note: null })
  })
})

describe('a wake counts as work', () => {
  it.each<[string, () => Message[]]>([
    ['it changed a file', worked],
    ['it ran something Seti cannot read', () => [call('Bash', { command: './check.sh' }), fakeResult()]],
    ['it sent something', () => [call('mcp__chat__send_message', { text: 'hi' }), fakeResult()]],
    ['it asked the user', () => [fakeAssistant('The queue is stuck. Should I restart the worker?'), fakeResult()]],
    ['it reported at length', () => [fakeAssistant('The queue holds one more job. '.repeat(20)), fakeResult()]],
    ['it failed', () => [fakeResult(true)]],
    ['it never ended', () => [call('Read', { file_path: 'a.md' })]],
    ['it took many steps', () => [...Array.from({ length: 60 }, () => call('Read', { file_path: 'a' })), fakeResult()]],
  ])('when %s', async (_why, turn) => {
    const id = await newTask()
    await stored(id, first, turn())
    expect(await countWake(id, 1)).toEqual({ streak: 1, note: null })
  })
})
