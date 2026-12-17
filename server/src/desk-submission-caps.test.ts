import type * as Sdk from '@anthropic-ai/claude-agent-sdk'
import { deskPersonName } from '@seti/shared'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { sql } from './db.js'
import { deskTurnEnded } from './desk-submissions.js'
import type * as SessionControl from './session-control.js'
import type * as SessionMirror from './session-mirror.js'
import { auditEvents } from './store/audit.js'
import { DEFINITION, EA, sendRaw, USER, withDesk } from './test-desks.js'

vi.mock('@anthropic-ai/claude-agent-sdk', async (importOriginal) => {
  const { FakeSdk, fakeResult } = await import('./fake-sdk.js')
  const fake = new FakeSdk(function* () {
    yield fakeResult()
  })
  return { ...(await importOriginal<typeof Sdk>()), query: fake.query }
})

/** Agents with a turn running; every agent here stays busy, so submissions wait. */
const live = vi.hoisted(() => ({ running: new Set<string>() }))

vi.mock('./session-mirror.js', async (importOriginal) => ({
  ...(await importOriginal<typeof SessionMirror>()),
  isRunning: (taskId: string) => live.running.has(taskId),
}))

vi.mock('./session-control.js', async (importOriginal) => {
  const start = async (taskId: string) => {
    live.running.add(taskId)
    return Promise.resolve('started' as const)
  }
  return {
    ...(await importOriginal<typeof SessionControl>()),
    runTurn: start,
    runTurnWhenIdle: async (taskId: string) =>
      live.running.has(taskId) ? Promise.resolve('busy' as const) : start(taskId),
  }
})

vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true })

/** Each test starts two minutes on, so the per-client minute of one never reaches the next. */
beforeEach(() => {
  vi.setSystemTime(new Date(Date.now() + 120_000))
  live.running.clear()
})

const submit = async (id: string, question = 'Hi', headers = USER) =>
  sendRaw('POST', `/tasks/${id}/desk/submissions`, { action: 'ask', values: { question } }, headers)

const states = async (id: string) =>
  (await sql<{ state: string }[]>`SELECT state FROM desk_submission WHERE task_id = ${id} ORDER BY id`).map(
    (row) => row.state,
  )

/** Past submissions of the agent's desk, answered, sent `minutesAgo` before now. */
async function history(id: string, count: number, person: string, minutesAgo: number) {
  const at = new Date(Date.now() - minutesAgo * 60_000).toISOString()
  await sql`INSERT INTO desk_submission (task_id, person, action, submitted, state, created_at)
    SELECT ${id}, ${person}, 'ask', '{}'::jsonb, 'answered', ${at} FROM generate_series(1, ${count})`
}

const busyDesk = async () => {
  const id = await withDesk()
  live.running.add(id)
  return id
}

describe('waiting submissions', () => {
  it('end unanswered when the desk is turned off, by hand or after an edit by the EA', async () => {
    const id = await busyDesk()
    expect((await submit(id)).status).toBe(200)
    await sendRaw('PUT', `/tasks/${id}/desk/enabled`, { enabled: false }, USER)
    expect(await states(id)).toEqual(['unanswered'])
    expect(await auditEvents.latest('task.desk_unanswered')).toMatchObject({ detail: { reason: 'desk_off' } })

    await sendRaw('PUT', `/tasks/${id}/desk/enabled`, { enabled: true }, USER)
    expect((await submit(id)).status).toBe(200)
    const revision = 1
    const edit = { definition: { ...DEFINITION, brief: 'Changed by the EA.' }, revision }
    expect((await sendRaw('PUT', `/tasks/${id}/desk`, edit, EA)).status).toBe(200)
    expect(await states(id)).toEqual(['unanswered', 'unanswered'])
  })

  it('end unanswered once they waited a day, rather than run under a changed desk', async () => {
    const id = await busyDesk()
    expect((await submit(id)).status).toBe(200)
    await sql`UPDATE desk_submission SET created_at = ${new Date(Date.now() - 25 * 3_600_000).toISOString()}
      WHERE task_id = ${id}`
    live.running.delete(id)
    await deskTurnEnded(id, 'idle')
    expect(await states(id)).toEqual(['unanswered'])
    expect(await auditEvents.latest('task.desk_unanswered')).toMatchObject({ detail: { reason: 'expired' } })
    expect(live.running.has(id)).toBe(false)
  })
})

describe('the caps on submissions', () => {
  it('refuses a person past twenty an hour, saying when to try again', async () => {
    const id = await busyDesk()
    await history(id, 20, 'local sign-in', 50)
    const res = await submit(id)
    expect(res.status).toBe(429)
    expect(await res.text()).toContain('You sent 20 to this desk this hour; try again in 10 minutes')
  })

  it('refuses a desk past sixty an hour and two hundred a day', async () => {
    const hour = await busyDesk()
    await history(hour, 60, 'someone else', 30)
    expect(await (await submit(hour)).text()).toContain('This desk took 60 this hour; try again in 30 minutes')
    const day = await busyDesk()
    await history(day, 200, 'someone else', 23 * 60)
    expect(await (await submit(day)).text()).toContain('This desk took 200 today; try again in 60 minutes')
  })

  it('limits one client to thirty sends a minute, refused ones counted', async () => {
    const id = await busyDesk()
    const statuses: number[] = []
    for (let n = 0; n < 30; n += 1) {
      const res = await sendRaw('POST', `/tasks/${id}/desk/submissions`, {}, USER)
      statuses.push(res.status)
    }
    expect(statuses.every((status) => status === 400)).toBe(true)
    const last = await sendRaw('POST', `/tasks/${id}/desk/submissions`, {}, USER)
    expect(last.status).toBe(429)
    expect(await last.text()).toContain('try again in a minute')
  })
})

describe('who sent it', () => {
  it('names an identity in one plain line of at most 120 characters', () => {
    expect(deskPersonName('ada@example.com')).toBe('ada@example.com')
    expect(deskPersonName('x'.repeat(200))).toHaveLength(120)
    expect(deskPersonName('ada\u202E@example.com')).toBe('an identity Seti cannot show')
    expect(deskPersonName(null)).toBe('an identity Seti cannot show')
  })
})
