import { describe, expect, it, vi } from 'vitest'
import { createApp } from './app.js'
import { messages, tasks } from './db.js'
import { retryLastPrompt } from './dropped-prompt.js'
import { isRunning, runTurn, sessionState } from './runner.js'
import { takeDatabaseAway } from './test-db.js'
import { startFailed } from './unstarted.js'
import { waitIdle } from './wait-idle.js'

/** A turn of "work" goes on until `finish`, whatever interrupts it; any other answers at once. */
const sdk = await vi.hoisted(async () => {
  const { FakeSdk, fakeAssistant, fakeResult } = await import('./fake-sdk.js')
  let finish = (): void => undefined
  let turns = 0
  const fake = new FakeSdk(async function* ({ text }) {
    turns += 1
    if (text === 'work') {
      await new Promise<void>((resolve) => {
        finish = resolve
      })
    }
    yield fakeAssistant(`answer to: ${text}`)
    yield fakeResult()
  })
  return {
    query: fake.query,
    turns: () => turns,
    finish: () => {
      finish()
    },
  }
})

vi.mock('@anthropic-ai/claude-agent-sdk', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  query: sdk.query,
}))

createApp()

async function newTask(id: string): Promise<string> {
  await tasks.insert({ id, title: id, repo_id: null, cwd: '/tmp', worktree: false, pr_urls: [] })
  return id
}

const statusOf = async (id: string) => (await tasks.get(id))?.status

/** Longer than what the database refused takes to be stored again. */
const RETRIED_MS = 10_000

async function failed(id: string): Promise<void> {
  await vi.waitFor(
    async () => {
      expect(await statusOf(id)).toBe('error')
    },
    { timeout: RETRIED_MS },
  )
}

const prompts = async (id: string) =>
  (await messages.page(id, 100)).messages.flatMap((row) =>
    row.kind === 'prompt' ? [[row.payload.text, row.payload.queued ?? null]] : [],
  )

/** Starts a turn of "work" and waits until the agent reads it. */
async function startWork(id: string): Promise<void> {
  const before = sdk.turns()
  await runTurn(id, 'work')
  await vi.waitFor(() => {
    expect(sdk.turns()).toBe(before + 1)
  })
}

/** Lets "work" end while PostgreSQL refuses every connection, until `over` says what that led to. */
async function finishAway(over: () => boolean): Promise<void> {
  const back = await takeDatabaseAway(process.env.SETI_DATABASE_URL ?? '')
  try {
    sdk.finish()
    await vi.waitFor(() => {
      expect(over()).toBe(true)
    })
  } finally {
    await back()
  }
}

describe('a turn the database went away from', () => {
  it('shows as failed once the database is back, and the agent takes its next message', async () => {
    const id = await newTask('away-turn')
    await startWork(id)
    await runTurn(id, 'and this')
    expect(await prompts(id)).toEqual([
      ['work', null],
      ['and this', 'waiting'],
    ])
    await finishAway(() => !isRunning(id))
    expect(sessionState(id)).toEqual({ open: false, background: 0 })
    await failed(id)
    expect((await tasks.get(id))?.last_error).toBeTruthy()
    await vi.waitFor(
      async () => {
        expect((await prompts(id))[1]).toEqual(['and this', 'removed'])
      },
      { timeout: RETRIED_MS },
    )

    await runTurn(id, 'next')
    await waitIdle(id)
    expect(await tasks.get(id)).toMatchObject({ status: 'idle', last_error: null })
    expect((await prompts(id)).at(-1)).toEqual(['next', null])
  })

  it('keeps the message that was to replace it, which Retry then sends', async () => {
    const id = await newTask('away-replaced')
    await startWork(id)
    await runTurn(id, 'instead', { interrupt: true })
    await finishAway(() => startFailed(id))
    await failed(id)
    expect(await retryLastPrompt(id)).toEqual({ prompt: 'instead', outcome: 'started' })
    await waitIdle(id)
    expect(await statusOf(id)).toBe('idle')
    expect((await prompts(id)).map(([text]) => text)).toEqual(['work', 'instead'])
  })
})
