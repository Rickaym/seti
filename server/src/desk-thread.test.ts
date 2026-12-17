import type * as Sdk from '@anthropic-ai/claude-agent-sdk'
import type { DeskListing, DeskThread } from '@seti/shared'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { sql } from './db.js'
import { deskTurnEnded } from './desk-submissions.js'
import type * as SessionControl from './session-control.js'
import type * as SessionMirror from './session-mirror.js'
import { CARD, sendRaw, showCard, USER, withDesk } from './test-desks.js'

vi.mock('@anthropic-ai/claude-agent-sdk', async (importOriginal) => {
  const { FakeSdk, fakeResult } = await import('./fake-sdk.js')
  const fake = new FakeSdk(function* () {
    yield fakeResult()
  })
  return { ...(await importOriginal<typeof Sdk>()), query: fake.query }
})

const live = vi.hoisted(() => ({ running: new Set<string>(), sent: [] as string[] }))

vi.mock('./session-mirror.js', async (importOriginal) => ({
  ...(await importOriginal<typeof SessionMirror>()),
  isRunning: (taskId: string) => live.running.has(taskId),
}))

vi.mock('./session-control.js', async (importOriginal) => {
  const start = async (taskId: string, prompt: string) => {
    live.running.add(taskId)
    live.sent.push(prompt)
    return Promise.resolve('started' as const)
  }
  return {
    ...(await importOriginal<typeof SessionControl>()),
    runTurn: start,
    runTurnWhenIdle: async (taskId: string, prompt: string) =>
      live.running.has(taskId) ? Promise.resolve('busy' as const) : start(taskId, prompt),
  }
})

beforeEach(() => {
  live.running.clear()
  live.sent.length = 0
})

async function data<T>(res: Response): Promise<T> {
  expect(res.status, await res.clone().text()).toBe(200)
  return ((await res.json()) as { data: T }).data
}

const thread = async (id: string) => data<DeskThread>(await sendRaw('GET', `/tasks/${id}/desk/thread`, undefined, USER))
const send = async (id: string, body: object) => sendRaw('POST', `/tasks/${id}/desk/submissions`, body, USER)

describe('the Desks list and a desk thread', () => {
  it('lists desks that are on, and reads one as people see it', async () => {
    const id = await withDesk()
    const off = await withDesk('self', false)
    const { desks } = await data<{ desks: DeskListing[] }>(await sendRaw('GET', '/desks', undefined, USER))
    expect(desks.map((desk) => desk.task_id)).toContain(id)
    expect(desks.map((desk) => desk.task_id)).not.toContain(off)
    expect((await sendRaw('GET', `/tasks/${off}/desk/thread`, undefined, USER)).status).toBe(409)

    expect((await send(id, { action: 'ask', values: { question: 'Where do I park?' } })).status).toBe(200)
    await showCard(id, { ...CARD, blocks: [{ kind: 'link', label: 'Map', url: 'https://maps.example/office' }] })
    const read = await thread(id)
    expect(read).toMatchObject({ intro: 'Your first weeks.', working: true })
    expect(read.actions.map((action) => action.id)).toEqual(['ask'])
    expect(read.submissions).toEqual([
      expect.objectContaining({
        person: 'local sign-in',
        action: 'Ask a question',
        values: [{ label: 'Your question', value: 'Where do I park?' }],
        state: 'running',
      }),
    ])
    expect(read.cards[0]?.card).toMatchObject({ blocks: [{ kind: 'link', host: 'maps.example' }] })
    expect(read.cards[0]?.submission_id).toBe(read.submissions[0]?.id)
  })
})

describe('an answer to a card', () => {
  it('takes one of its choices, from the newest card that asks only', async () => {
    const id = await withDesk()
    const asking = JSON.parse((await showCard(id, { ...CARD, ask: { choices: ['Yes', 'No'] } })).text) as {
      card_id: number
    }
    expect((await send(id, { card: asking.card_id, choice: 'Maybe' })).status).toBe(400)
    expect((await send(id, { card: asking.card_id, choice: 'Yes' })).status).toBe(200)
    expect(live.sent.at(-1)).toContain(`action="a reply to card ${String(asking.card_id)}"`)
    expect(live.sent.at(-1)).toContain('Choice (choice): Yes')
    const read = await thread(id)
    expect(read.submissions.at(-1)).toMatchObject({ action: `a reply to card ${String(asking.card_id)}` })

    live.running.delete(id)
    await deskTurnEnded(id, 'idle')
    const older = JSON.parse((await showCard(id, { ...CARD, ask: { choices: ['A', 'B'] } })).text) as {
      card_id: number
    }
    await showCard(id, { ...CARD, ask: { fields: ['team'], submit: 'Send' } })
    const stale = await send(id, { card: older.card_id, choice: 'A' })
    expect(stale.status).toBe(409)
    expect(await stale.text()).toContain('no longer takes answers')
  })

  it("takes the fields a card asks for, checked as the desk's own", async () => {
    const id = await withDesk()
    const asking = JSON.parse((await showCard(id, { ...CARD, ask: { fields: ['team'], submit: 'Send' } })).text) as {
      card_id: number
    }
    expect((await send(id, { card: asking.card_id, values: { team: 'Sales' } })).status).toBe(400)
    expect((await send(id, { card: asking.card_id, choice: 'Yes' })).status).toBe(400)
    expect((await send(id, { card: asking.card_id, values: { team: 'Platform' } })).status).toBe(200)
    expect(live.sent.at(-1)).toContain('Team (team): Platform')
    expect((await send(id, { card: 999_999, choice: 'Yes' })).status).toBe(404)
    const [row] = await sql<{ action: string }[]>`SELECT action FROM desk_submission
      WHERE task_id = ${id} ORDER BY id DESC LIMIT 1`
    expect(row?.action).toBe(`card:${String(asking.card_id)}`)
  })

  it('takes one answer per card: two taps at once start one turn, and a later repeat is refused', async () => {
    const id = await withDesk()
    const asking = JSON.parse((await showCard(id, { ...CARD, ask: { choices: ['Yes', 'No'] } })).text) as {
      card_id: number
    }
    const both = await Promise.all([
      send(id, { card: asking.card_id, choice: 'Yes' }),
      send(id, { card: asking.card_id, choice: 'No' }),
    ])
    expect(both.map((res) => res.status).toSorted((a, b) => a - b)).toEqual([200, 409])
    expect(live.sent).toHaveLength(1)
    expect((await thread(id)).cards.at(-1)).toMatchObject({ id: asking.card_id, answered: true })

    live.running.delete(id)
    await deskTurnEnded(id, 'idle')
    await deskTurnEnded(id, 'idle')
    const later = await send(id, { card: asking.card_id, choice: 'No' })
    expect(later.status).toBe(409)
    expect(await later.text()).toContain('This card was answered already')
    expect(live.sent.filter((prompt) => prompt.includes('a reply to card'))).toHaveLength(1)
  })
})
