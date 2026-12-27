import fs from 'node:fs'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { createApp } from './app.js'
import { messages, sql, tasks, transaction } from './db.js'
import { endSession, registerContextProvider } from './runner.js'
import { auditEvents } from './store/audit.js'
import { taskInputs } from './store/inputs.js'
import { teamDeliveries, teamMessages, type DeliveryOutcome, type HandOverTerms } from './store/team.js'
import { inLane } from './task-lane.js'
import { takeUpHandOvers } from './team-handover.js'
import { ensureMember, postTeamMessage, TEAM_BURST } from './team.js'
import { gate, takeLane } from './test-team.js'
import { waitIdle } from './wait-idle.js'

const scratch = await vi.hoisted(async () => {
  const { mkdtempSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const nodePath = await import('node:path')
  const root = mkdtempSync(nodePath.join(tmpdir(), 'seti-team-handover-test-'))
  process.env.SETI_HOME = nodePath.join(root, 'seti')
  process.env.SETI_CLAUDE_HOME = nodePath.join(root, 'claude')
  return root
})

const sdk = await vi.hoisted(async () => {
  const { FakeSdk, fakeResult } = await import('./fake-sdk.js')
  return new FakeSdk(function* () {
    yield fakeResult()
  })
})

vi.mock('@anthropic-ai/claude-agent-sdk', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  query: sdk.query,
}))

/** Registers what a turn takes along, updates among it. */
createApp()

/** Agents whose session start waits for the gate. */
const slowStarts = new Map<string, Promise<void>>()
registerContextProvider(async (taskId) => {
  await slowStarts.get(taskId)
  return null
})

const created: string[] = []

async function agent(title: string) {
  const id = `handover-${String(created.length + 1)}`
  created.push(id)
  await tasks.insert({ id, title, repo_id: null, cwd: scratch, worktree: false, pr_urls: [] })
  return { id, handle: (await ensureMember({ id, title })).handle }
}

const received = async (id: string) =>
  (await messages.page(id, 100)).messages.flatMap((row) =>
    row.kind === 'input' && row.payload.source === 'team' ? [row.payload.message_id] : [],
  )

const SOON_MS = 2_000

/** The post's answer, or `waits` when it is still not there after two seconds. */
const soon = async <T>(post: Promise<T>): Promise<T | 'waits'> =>
  Promise.race([
    post,
    new Promise<'waits'>((resolve) => {
      setTimeout(() => {
        resolve('waits')
      }, SOON_MS)
    }),
  ])

afterEach(async () => {
  for (const id of created) {
    await endSession(id)
  }
})

afterAll(() => {
  fs.rmSync(scratch, { recursive: true, force: true })
})

const deliveredTo = async (id: string) => {
  await auditEvents.settled()
  return (await auditEvents.ofSubject('team.message_delivered', id)).map(({ detail }) => [
    detail.message_id,
    detail.mode,
    detail.reason,
  ])
}

const storedFor = async (messageId: number) =>
  (await teamDeliveries.forMessages([messageId])).map(({ mode, reason }) => ({ mode, reason }))

describe('a post to agents that are slow to take it', () => {
  it('answers at once and reaches each of them later, in order', async () => {
    const [starting, busy] = [await agent('Starting up'), await agent('Lane taken')]
    const start = gate()
    slowStarts.set(starting.id, start.opened)
    const text = `@${starting.handle} @${busy.handle}`
    const first = await soon(postTeamMessage({ kind: 'user' }, `@${starting.handle} wake up`))
    const free = takeLane(busy.id)
    const second = await soon(postTeamMessage({ kind: 'user' }, `${text} second`))
    const third = await soon(postTeamMessage({ kind: 'user' }, `${text} third`))
    const before = await received(busy.id)
    start.open()
    await free()
    expect([first, second, third]).not.toContain('waits')
    expect(before).toEqual([])
    await Promise.all([waitIdle(starting.id), waitIdle(busy.id)])
    const ids = [first, second, third].flatMap((posted) => (posted === 'waits' ? [] : [posted.message.id]))
    expect(await received(starting.id)).toEqual(ids)
    expect(await received(busy.id)).toEqual(ids.slice(1))
    expect(sdk.prompts.join('\n')).toContain(`${text} third`)
  })

  it('reaches one agent while another still starts', async () => {
    const [stuck, free] = [await agent('Stuck start'), await agent('Free to go')]
    const release = takeLane(stuck.id)
    const posted = await postTeamMessage({ kind: 'user' }, `@${stuck.handle} @${free.handle} go`)
    await waitIdle(free.id)
    expect(await received(free.id)).toEqual([posted.message.id])
    expect(await received(stuck.id)).toEqual([])
    await release()
    await waitIdle(stuck.id)
    expect(await received(stuck.id)).toEqual([posted.message.id])
  })

  it('keeps the order messages of several authors were stored in', async () => {
    const target = await agent('Ordered target')
    const authors = await Promise.all(Array.from({ length: 4 }, async (_, i) => agent(`Ordered author ${String(i)}`)))
    const release = takeLane(target.id)
    const posts = await Promise.all(
      [...authors, ...authors].map(async ({ id }, i) =>
        postTeamMessage({ kind: 'task', taskId: id }, `@${target.handle} note ${String(i)}`),
      ),
    )
    await release()
    await waitIdle(target.id)
    expect(await received(target.id)).toEqual(posts.map((posted) => posted.message.id).sort((a, b) => a - b))
  })

  it('answers from within the recipient own lane without running in it', async () => {
    const target = await agent('Posts to itself in lane')
    const inside = await inLane(target.id, async () => {
      const posted = await postTeamMessage({ kind: 'user' }, `@${target.handle} later`)
      return { posted, got: await received(target.id) }
    })
    expect(inside.got).toEqual([])
    await waitIdle(target.id)
    expect(await received(target.id)).toEqual([inside.posted.message.id])
  })

  it('counts what is still on its way towards the burst limit', async () => {
    const target = await agent('Burst while busy')
    const authors = await Promise.all(
      Array.from({ length: TEAM_BURST.deliveries + 1 }, async (_, i) => agent(`Burst sender ${String(i)}`)),
    )
    const release = takeLane(target.id)
    const reasons: (string | null | undefined)[] = []
    for (const { id } of authors) {
      const posted = await postTeamMessage({ kind: 'task', taskId: id }, `@${target.handle} status?`)
      reasons.push(posted.deliveries[0]?.reason)
    }
    expect(reasons).toEqual([...Array.from({ length: TEAM_BURST.deliveries }, () => null), 'burst'])
    await release()
    await waitIdle(target.id)
  })
})

describe('what a delivery says', () => {
  it('is the plan at first, then what really happened, audited once', async () => {
    const target = await agent('Archived meanwhile')
    const release = takeLane(target.id)
    const posted = await postTeamMessage({ kind: 'user' }, `@${target.handle} are you there?`)
    expect(posted.deliveries).toEqual([{ task_id: target.id, handle: target.handle, mode: 'start', reason: null }])
    expect(await storedFor(posted.message.id)).toEqual([{ mode: 'start', reason: null }])
    expect(await deliveredTo(target.id)).toEqual([])
    await sql`UPDATE task SET archived_at = ${new Date().toISOString()} WHERE id = ${target.id}`
    await release()
    await waitIdle(target.id)
    const [stored] = await storedFor(posted.message.id)
    expect(stored?.mode).toBe('held')
    expect(stored?.reason).toMatch(/archived/)
    expect(await deliveredTo(target.id)).toEqual([[String(posted.message.id), 'held', stored?.reason]])
  })

  it('takes no open delivery up twice', async () => {
    const target = await agent('Taken up once')
    const release = takeLane(target.id)
    const posted = await postTeamMessage({ kind: 'user' }, `@${target.handle} once`)
    await takeUpHandOvers()
    await release()
    await waitIdle(target.id)
    await takeUpHandOvers()
    await waitIdle(target.id)
    expect(await received(target.id)).toEqual([posted.message.id])
    expect(await deliveredTo(target.id)).toEqual([[String(posted.message.id), 'start', null]])
  })
})

describe('a restart between storing a message and handing it over', () => {
  const STARTS: DeliveryOutcome = { mode: 'start', reason: null }
  const RECEIPT = {
    kind: 'message',
    task_id: 'someone',
    handle: 'someone',
    source_id: '1',
    said_at: '2026-01-01T00:00:00.000Z',
    words: 'ship it',
    later: 0,
  } as const

  /** Stores a message as a process that stopped right after leaves it. */
  async function leftOpen(taskId: string, terms: Partial<HandOverTerms> = {}, planned: DeliveryOutcome = STARTS) {
    const message = await teamMessages.insert({
      author_kind: 'user',
      author_task_id: null,
      author_handle: null,
      text: 'before the restart',
      mentions: [],
    })
    const plan = { kind: 'mention', priority: 'now', skip: null, hold: null, startIdle: true, ...terms } as const
    await transaction(async (tx) => teamDeliveries.open(tx, message, [{ task_id: taskId, planned, terms: plan }]))
    return message
  }

  it('hands each message over once, in order, with the words attached to it', async () => {
    const target = await agent('Back after restart')
    const [first, second] = [await leftOpen(target.id), await leftOpen(target.id, { kind: 'direct', receipt: RECEIPT })]
    await takeUpHandOvers()
    await waitIdle(target.id)
    expect(await received(target.id)).toEqual([first.id, second.id])
    const receipts = await taskInputs.receipts([{ id: second.id, to_task_id: target.id }])
    expect(receipts.get(second.id)?.words).toBe('ship it')
    expect(await auditEvents.ofSubject('team.user_words_shown', target.id)).toHaveLength(1)
    expect((await deliveredTo(target.id)).map(([id]) => id)).toEqual([String(first.id), String(second.id)])
    expect(await teamDeliveries.listOpen()).toEqual([])
  })

  it('keeps a hold, and tells apart what the agent had read already', async () => {
    const [held, read] = [await agent('Held over restart'), await agent('Read before restart')]
    const waits = await leftOpen(held.id, { hold: 'loop' }, { mode: 'held', reason: 'loop' })
    const seen = await leftOpen(read.id)
    const input = {
      source: 'team',
      kind: 'mention',
      message_id: seen.id,
      subject: 'user',
      title: '',
      body: '',
      url: null,
    }
    await messages.insert(read.id, { kind: 'input', payload: input } as never, [])
    await messages.insert(read.id, { kind: 'prompt', payload: { text: 'updates', auto: true } } as never, [])
    await takeUpHandOvers()
    await Promise.all([waitIdle(held.id), waitIdle(read.id)])
    expect(await storedFor(waits.id)).toEqual([{ mode: 'held', reason: 'loop' }])
    expect(await received(held.id)).toEqual([waits.id])
    expect(await storedFor(seen.id)).toEqual([STARTS])
    expect(await received(read.id)).toEqual([seen.id])
  })

  it('leaves the message for the turn that resumes the agent', async () => {
    const target = await agent('Resumes by itself')
    const message = await leftOpen(target.id)
    await takeUpHandOvers([target.id])
    await waitIdle(target.id)
    expect(await storedFor(message.id)).toEqual([{ mode: 'held', reason: 'restart' }])
    expect((await taskInputs.waitingTeamMessages(target.id, [message.id])).has(message.id)).toBe(true)
  })
})
