import { listedStatus, needsYou, type Task, type TaskListEntry } from '@seti/shared'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { createApp } from './app.js'
import { messages, sql, tasks } from './db.js'
import { LIMIT_BACKOFF, LIMIT_CONTINUES, LIMIT_MARGIN_MS } from './limit-wait.js'
import { continueDue, type LimitPace } from './limit-waker.js'
import { needsYouTasks } from './needs-you-count.js'
import { markRestartCut } from './restart-resume.js'
import { endSession, runTurn } from './runner.js'
import { auditEvents } from './store/audit.js'
import { limitWaits } from './store/limit-waits.js'
import { userApi } from './test-api.js'
import { waitIdle } from './wait-idle.js'

/** How each agent's next turns end, by task id; a task with none left answers plainly. */
const sdk = await vi.hoisted(async () => {
  const { FakeSdk, fakeAssistant, fakeMessage, fakeResult } = await import('./fake-sdk.js')
  const outcomes = new Map<string, ('plan' | 'plan_unknown' | 'burst' | 'auth')[]>()
  const resets: number[] = []
  const limitText = "You've hit your limit, resets 2pm"
  const limited = (text: string, error: string, status: number) => [
    fakeMessage('assistant', { parent_tool_use_id: null, error, message: { content: [{ type: 'text', text }] } }),
    fakeMessage('result', {
      subtype: 'success',
      is_error: true,
      result: text,
      api_error_status: status,
      errors: [],
      total_cost_usd: 0,
      duration_ms: 1,
      num_turns: 1,
    }),
  ]
  const rejected = (resetsAt: number | undefined) =>
    fakeMessage('rate_limit_event', {
      rate_limit_info: {
        status: 'rejected',
        rateLimitType: 'five_hour',
        ...(resetsAt === undefined ? {} : { resetsAt }),
      },
    })
  const fake = new FakeSdk(function* ({ session }) {
    const task = session.options.env?.SETI_TASK_ID ?? ''
    const next = outcomes.get(task)?.shift()
    if (next === 'plan') {
      const at = Math.floor(Date.now() / 1000) + 2 * 3600 + resets.length * 60
      resets.push(at)
      yield rejected(at)
      yield* limited(limitText, 'rate_limit', 429)
    } else if (next === 'plan_unknown') {
      yield rejected(undefined)
      yield* limited(limitText, 'rate_limit', 429)
    } else if (next === 'burst') {
      yield* limited('API Error: Request rejected (429), try again shortly', 'rate_limit', 429)
    } else if (next === 'auth') {
      yield* limited('API Error: 401 authentication_failed', 'authentication_failed', 401)
    } else {
      yield fakeAssistant('Done.')
      yield fakeResult()
    }
  })
  return { outcomes, resets, limitText, query: fake.query }
})

vi.mock('@anthropic-ai/claude-agent-sdk', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  query: sdk.query,
}))

const app = createApp()
const { sendOk } = userApi(app, { prefix: '/api/tasks' })
const created: string[] = []

afterAll(async () => {
  for (const id of created) {
    await endSession(id)
  }
})

type Outcome = 'plan' | 'plan_unknown' | 'burst' | 'auth'

/** A new agent whose first turn, and the turns after it, end as `outcomes` say. */
async function agentAfter(...outcomes: Outcome[]): Promise<string> {
  const id = `limit-task-${String(created.length + 1)}`
  await tasks.insert({ id, title: id, repo_id: null, cwd: '/tmp', worktree: false, pr_urls: [] })
  created.push(id)
  sdk.outcomes.set(id, outcomes)
  await runTurn(id, `Work on ${id}`)
  await waitIdle(id)
  return id
}

const task = async (id: string) => sendOk<Task>('GET', `/${id}`)

/** A pace that records the gaps it would wait instead of waiting them. */
function recordedPace(): LimitPace & { waits: number[] } {
  const waits: number[] = []
  return {
    group: 3,
    staggerMs: 2000,
    tickMs: 30_000,
    waits,
    wait: async (ms) => {
      waits.push(ms)
      return Promise.resolve()
    },
  }
}

/** Continues the agents due at `at` and waits until the turns they started ended. */
async function continueAt(at: number, pace: LimitPace = recordedPace()): Promise<number> {
  const count = await continueDue(pace, at)
  for (const id of created) {
    await waitIdle(id)
  }
  return count
}

const later = () => Date.now() + 3 * 3_600_000

async function audited(id: string) {
  await auditEvents.settled()
  return sql<{ actor: string; detail: string }[]>`SELECT actor, detail FROM audit_event
    WHERE kind = 'task.limit_continued' AND subject_id = ${id} ORDER BY id`
}

const retries = async (id: string) =>
  (await messages.page(id, 100)).messages.filter((row) => row.kind === 'prompt' && row.payload.retry === true).length

describe('an agent a usage limit stopped', () => {
  it('waits for the plan reset out of Needs you, and Seti continues it as Retry does', async () => {
    const id = await agentAfter('plan')
    const waiting = await task(id)
    const resetsAt = new Date((sdk.resets.at(-1) ?? 0) * 1000).toISOString()
    expect(waiting).toMatchObject({ status: 'waiting', last_error: null })
    expect(waiting.limit_wait).toEqual({
      kind: 'plan',
      resets_at: resetsAt,
      continues_at: new Date(Date.parse(resetsAt) + LIMIT_MARGIN_MS).toISOString(),
      reason: sdk.limitText,
      continues: 0,
    })
    const entry = (await sendOk<TaskListEntry[]>('GET', '')).find((each) => each.id === id)
    const shown = entry === undefined ? null : listedStatus(entry)
    expect(shown).toBe('waiting')
    expect(shown !== null && needsYou(shown)).toBe(false)
    expect((await needsYouTasks()).map((each) => each.id)).not.toContain(id)

    expect(await continueAt(Date.parse(resetsAt))).toBe(0)
    expect(await continueAt(later())).toBe(1)
    expect(await task(id)).toMatchObject({ status: 'idle', limit_wait: null })
    expect(await retries(id)).toBe(1)
    expect(await limitWaits.of(id)).toBeUndefined()
    const [event] = await audited(id)
    expect(event?.actor).toBe('system')
    expect(JSON.parse(event?.detail ?? '{}')).toMatchObject({ reason: 'limit_reset', kind: 'plan', continue: 1 })
  })

  it('continues thirty waiting agents a few at a time, the longest waiting first', async () => {
    const ids: string[] = []
    for (let i = 0; i < 30; i += 1) {
      ids.push(await agentAfter('plan'))
    }
    const order = (
      await sql<{ task_id: string }[]>`SELECT task_id FROM limit_wait
      WHERE task_id = ANY(${ids}) ORDER BY since, task_id`
    ).map((row) => row.task_id)
    const pace = recordedPace()
    expect(await continueAt(later(), pace)).toBe(3)
    expect(pace.waits).toEqual([2000, 2000])
    const statuses = await Promise.all(ids.map(async (id) => (await task(id)).status))
    expect(statuses.filter((status) => status === 'waiting')).toHaveLength(27)
    for (const id of order.slice(0, 3)) {
      expect((await task(id)).status).toBe('idle')
    }
    expect(await continueAt(later())).toBe(3)
    expect((await task(order[3] ?? '')).status).toBe('idle')
    for (let left = 24; left > 0; left -= 3) {
      expect(await continueAt(later())).toBe(3)
    }
    expect(await continueAt(later())).toBe(0)
  })

  it('waits again when the limit is hit again, and stops with the error after the cap', async () => {
    const id = await agentAfter('plan', 'plan', 'plan', 'plan')
    const first = (await task(id)).limit_wait?.resets_at
    for (let n = 1; n <= LIMIT_CONTINUES - 1; n += 1) {
      await continueAt(later())
      const again = await task(id)
      expect(again).toMatchObject({ status: 'waiting', limit_wait: { continues: n } })
      expect(again.limit_wait?.resets_at).not.toBe(first)
    }
    await continueAt(later())
    expect(await task(id)).toMatchObject({ status: 'error', last_error: sdk.limitText, limit_wait: null })
    expect(await limitWaits.of(id)).toBeUndefined()
    expect(await audited(id)).toHaveLength(LIMIT_CONTINUES)
  })

  it('backs off when the runtime gives no reset time', async () => {
    const before = Date.now()
    const id = await agentAfter('plan_unknown')
    const wait = (await task(id)).limit_wait
    expect(wait).toMatchObject({ kind: 'plan', resets_at: null })
    const after = Date.parse(wait?.continues_at ?? '') - before
    expect(after).toBeGreaterThanOrEqual(LIMIT_BACKOFF.plan.firstMs)
    expect(after).toBeLessThan(LIMIT_BACKOFF.plan.firstMs + 60_000)
  })

  it('retries a short burst limit within minutes', async () => {
    const before = Date.now()
    const id = await agentAfter('burst')
    const wait = (await task(id)).limit_wait
    expect(wait).toMatchObject({ kind: 'burst', resets_at: null })
    const after = Date.parse(wait?.continues_at ?? '') - before
    expect(after).toBeGreaterThanOrEqual(LIMIT_BACKOFF.burst.firstMs)
    expect(after).toBeLessThan(LIMIT_BACKOFF.burst.firstMs + 60_000)
    await continueAt(Date.now() + LIMIT_BACKOFF.burst.firstMs + 60_000)
    expect((await task(id)).status).toBe('idle')
  })

  it('does not treat a sign-in failure as a limit', async () => {
    const id = await agentAfter('auth')
    expect(await task(id)).toMatchObject({ status: 'error', limit_wait: null })
    expect(await limitWaits.of(id)).toBeUndefined()
    expect((await needsYouTasks()).map((each) => each.id)).toContain(id)
  })

  it('keeps waiting through a restart of Seti and continues after it', async () => {
    const id = await agentAfter('plan')
    const cut = await markRestartCut()
    expect([...cut.notify, ...cut.resume.map((each) => each.taskId)]).not.toContain(id)
    expect((await task(id)).status).toBe('waiting')
    expect(await continueAt(later())).toBeGreaterThanOrEqual(1)
    expect((await task(id)).status).toBe('idle')
  })

  it('continues now when the user retries, which starts the count over', async () => {
    const id = await agentAfter('plan')
    await sendOk<Task>('POST', `/${id}/retry`)
    await waitIdle(id)
    expect(await task(id)).toMatchObject({ status: 'idle', limit_wait: null })
    expect(await limitWaits.of(id)).toBeUndefined()
    expect(await audited(id)).toHaveLength(0)
  })

  it('stops waiting when the user stops it, and Seti leaves it stopped', async () => {
    const id = await agentAfter('plan')
    await sendOk<Task>('POST', `/${id}/stop`)
    expect(await task(id)).toMatchObject({ status: 'stopped', limit_wait: null })
    expect(await limitWaits.of(id)).toBeUndefined()
    await continueAt(later())
    expect((await task(id)).status).toBe('stopped')
    expect(await retries(id)).toBe(0)
  })
})
