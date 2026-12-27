import { randomUUID } from 'node:crypto'
import type { MessageRow } from '@seti/shared'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { messages, sql, tasks } from './db.js'
import { goldenCorpus } from './golden/corpus.js'
import { cache, redisReady } from './redis.js'
import { rewinds } from './store/rewinds.js'
import { agentTodos, forgetSubtasks, subtaskBriefs, subtaskOf } from './subtask-cache.js'
import { agentCall, completedResult } from './subtask-fixtures.js'
import { TaskFold } from './task-fold.js'

vi.hoisted(() => {
  process.env.SETI_REDIS_URL = process.env.SETI_TEST_REDIS_URL ?? '/run/seti-redis/redis.sock'
})

const code = vi.hoisted(() => ({ version: 'one' }))
vi.mock('./fold-version.js', () => ({ foldVersion: async () => Promise.resolve(code.version) }))

/** Enough of Seti's own lines to make a transcript long, which is saved as soon as it is read. */
const FILLER = 201

async function newTask(): Promise<string> {
  const id = randomUUID()
  await tasks.insert({ id, title: 'Folder', repo_id: null, cwd: '/tmp', worktree: false, pr_urls: [] })
  await sql`INSERT INTO task_message (task_id, kind, payload, created_at)
    SELECT ${id}, 'seti', '{"error":"A line"}', '2026-01-01T00:00:00.000Z' FROM generate_series(1, ${FILLER})`
  return id
}

async function store(taskId: string, rows: readonly MessageRow[]): Promise<void> {
  for (const row of rows) {
    if (row.kind !== 'unreadable') {
      await messages.insert(taskId, row, [])
    }
  }
}

/** What a fold holds, as the views read it and as the next message would change it. */
async function held(fold: TaskFold) {
  const { subtasks, todos, shells, rows } = await fold.current()
  return structuredClone({
    rows,
    briefs: subtasks.briefs(null),
    todos: todos.todos(),
    shells: shells.shells(0),
    running: shells.runningCommands(0),
    saved: { subtasks: subtasks.save(), todos: todos.save(), calls: shells.save().calls, jobs: shells.liveJobs(0) },
  })
}

const savedKey = (taskId: string) => `fold:${taskId}`

const isSaved = async (taskId: string) => (await cache.get(savedKey(taskId))) !== undefined

/** Folds what is stored now and waits until a next start would find it. */
async function foldAndSave(taskId: string): Promise<void> {
  await new TaskFold(taskId).current()
  await vi.waitFor(async () => {
    expect(await isSaved(taskId)).toBe(true)
  })
}

/** The fold as a start reads it, with how many messages that took. */
async function restarted(taskId: string) {
  const read = vi.spyOn(messages, 'firstAfter')
  const result = await held(new TaskFold(taskId))
  const pages = await Promise.all(read.mock.results.map(async (page) => page.value as Promise<MessageRow[]>))
  read.mockRestore()
  return { result, messages: pages.flat().length }
}

/** The fold of the whole transcript, with no saved one to start from. */
async function whole(taskId: string) {
  const saved = await cache.get(savedKey(taskId))
  await cache.del(savedKey(taskId))
  const result = await held(new TaskFold(taskId))
  await vi.waitFor(async () => {
    expect(await isSaved(taskId)).toBe(true)
  })
  if (saved !== undefined) {
    await cache.set(savedKey(taskId), saved, 60)
  }
  return result
}

beforeAll(async () => {
  expect(await redisReady(5000)).toBe(true)
  // A new database waits for the sweep of older messages, which the server ends as it starts.
  await sql`DELETE FROM scrub_backfill`
})

beforeEach(() => {
  code.version = 'one'
})

describe('a fold saved before a restart', () => {
  it.each(goldenCorpus().map(({ name, rows }) => [name, rows] as const))(
    'goes on to what the whole transcript folds into: %s',
    async (_name, rows) => {
      for (const share of [0.2, 0.5, 0.8, 1]) {
        const cut = Math.floor(rows.length * share)
        const id = await newTask()
        await store(id, rows.slice(0, cut))
        await foldAndSave(id)
        await store(id, rows.slice(cut))

        const { result, messages: read } = await restarted(id)
        expect(read).toBe(rows.slice(cut).filter((row) => row.kind !== 'unreadable').length)
        expect(result).toEqual(await whole(id))
      }
    },
  )

  it('stays right after a rewind and the messages that follow it', async () => {
    const [transcript] = goldenCorpus()
    const rows = transcript?.rows ?? []
    const id = await newTask()
    await store(id, rows)
    await foldAndSave(id)
    const [first] = await sql<{ id: number; last: number }[]>`SELECT MIN(id) AS id, MAX(id) AS last
      FROM task_message WHERE task_id = ${id}`
    await rewinds.insert({
      task_id: id,
      prompt_message_id: first?.id ?? 0,
      last_message_id: first?.last ?? 0,
      message_count: rows.length,
      prompt_text: 'Again',
      restore: 'conversation',
      state: 'applied',
      resume_at: null,
      drops_turn: null,
      files_changed: [],
    })
    await store(id, rows)

    expect((await restarted(id)).result).toEqual(await whole(id))
  })

  it('is read again from the transcript once the folding code changed', async () => {
    const id = await newTask()
    await foldAndSave(id)
    expect((await restarted(id)).messages).toBe(0)
    code.version = 'two'
    expect((await restarted(id)).messages).toBe(FILLER)
  })

  it('is not used when the task no longer has the messages it was folded from', async () => {
    const id = await newTask()
    await foldAndSave(id)
    await sql`DELETE FROM task_message WHERE id = (SELECT MIN(id) FROM task_message WHERE task_id = ${id})`
    expect((await restarted(id)).messages).toBe(FILLER - 1)
  })

  it('is neither used nor saved while older messages are being redacted again', async () => {
    const id = await newTask()
    await foldAndSave(id)
    await sql`INSERT INTO scrub_backfill (target, below) VALUES ('task_message', 5)`
    try {
      expect((await restarted(id)).messages).toBe(FILLER)
      await cache.del(savedKey(id))
      await new TaskFold(id).current()
      expect(await isSaved(id)).toBe(false)
    } finally {
      await sql`DELETE FROM scrub_backfill`
    }
  })

  it('goes with the task it belongs to', async () => {
    const id = await newTask()
    await foldAndSave(id)
    forgetSubtasks(id)
    await vi.waitFor(async () => {
      expect(await isSaved(id)).toBe(false)
    })
  })

  it("keeps a subagent's prompt and report out of Redis and reads them from the transcript", async () => {
    const id = await newTask()
    await messages.insert(id, agentCall('toolu_long', 'Audit the parser'), [])
    const report = 'Two bugs found.\n\nThe second line names them.'
    await messages.insert(id, completedResult('toolu_long', 'a1', report), [])
    await foldAndSave(id)

    const text = JSON.stringify(await cache.get(savedKey(id)))
    expect(text).toContain('Two bugs found.')
    expect(text).not.toContain('The second line')
    expect(text).not.toContain('Do this: Audit the parser')
    expect(await subtaskBriefs(id, null)).toHaveLength(1)
    expect(await agentTodos(id)).toEqual([])
    expect(await subtaskOf(id, 'toolu_long', null)).toMatchObject({
      prompt: 'Do this: Audit the parser',
      result: report,
      summary: 'Two bugs found.',
    })
  })
})
