import fs from 'node:fs'
import path from 'node:path'
import { createTaskInput, needsYou, type Task } from '@seti/shared'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { asAgent } from './access.js'
import { recreateWorktrees } from './archive-worktrees.js'
import { SETI_HOME } from './config.js'
import { messages, sql, tasks } from './db.js'
import { checkFloor, diskFloor, resetFloor } from './disk-floor.js'
import { continueDue, type LimitPace } from './limit-waker.js'
import { endSession, runAutoTurn, runTurn } from './runner.js'
import { auditEvents } from './store/audit.js'
import { diskWaits } from './store/disk-waits.js'
import { stopTask } from './task-transcript.js'
import { startTask } from './tasks.js'
import { waitIdle } from './wait-idle.js'

/** Turns whose text is "hold" wait for the test to let them end. */
const sdk = await vi.hoisted(async () => {
  const { FakeSdk, fakeAssistant, fakeResult } = await import('./fake-sdk.js')
  let release: () => void = () => undefined
  const held = { gate: Promise.resolve() }
  const fake = new FakeSdk(async function* ({ text }) {
    if (text.includes('hold')) {
      await held.gate
    }
    yield fakeAssistant('Done.')
    yield fakeResult()
  })
  const block = () => {
    held.gate = new Promise((resolve) => {
      release = resolve
    })
  }
  return {
    query: fake.query,
    block,
    release: () => {
      release()
    },
  }
})

vi.mock('@anthropic-ai/claude-agent-sdk', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  query: sdk.query,
}))

const GB = 1024 ** 3
const DISK_FILE = process.env.SETI_TEST_DISK_FILE ?? ''
const created: string[] = []
fs.mkdirSync(SETI_HOME, { recursive: true })

/** Sets every disk's free space as Seti reads it, then has Seti read it. */
async function freeSpace(free: number): Promise<void> {
  fs.writeFileSync(DISK_FILE, JSON.stringify({ free, total: 100 * GB }))
  await checkFloor()
}

async function agent(name: string): Promise<string> {
  const id = `disk-${name}-${String(created.length + 1)}`
  await tasks.insert({ id, title: id, repo_id: null, cwd: '/tmp', worktree: false, pr_urls: [] })
  created.push(id)
  return id
}

const task = async (id: string): Promise<Task> => {
  const found = await tasks.get(id)
  if (found === undefined) {
    throw new Error(`no task ${id}`)
  }
  return found
}

const prompts = async (id: string) =>
  (await messages.page(id, 100)).messages.flatMap((row) => (row.kind === 'prompt' ? [row.payload.text] : []))

const pace: LimitPace = { group: 3, staggerMs: 0, tickMs: 30_000, wait: async () => Promise.resolve() }

async function continueAll(): Promise<number> {
  const count = await continueDue(pace)
  for (const id of created) {
    await waitIdle(id)
  }
  return count
}

beforeEach(async () => {
  resetFloor()
  await diskWaits.setUnder(null)
  await freeSpace(50 * GB)
})

afterAll(async () => {
  for (const id of created) {
    await endSession(id)
  }
})

describe('a turn under the disk floor', () => {
  it('waits for disk space outside Needs you, keeps the messages and sends them in order once there is room', async () => {
    const first = await agent('first')
    const second = await agent('second')
    await freeSpace(8 * GB)
    expect(await runTurn(first, 'one')).toBe('held')
    expect(await runTurn(second, 'other')).toBe('held')
    expect(await runTurn(first, 'two')).toBe('held')
    const waiting = await task(first)
    expect(waiting.status).toBe('waiting')
    expect(waiting.disk_wait).toMatchObject({ messages: 2, free_bytes: 8 * GB, floor_bytes: 10 * GB })
    expect(needsYou(waiting.status)).toBe(false)
    expect(diskFloor().waiting.map((w) => w.id)).toEqual([first, second])
    expect(await prompts(first)).toEqual([])

    expect(await continueAll()).toBe(0)
    await freeSpace(11 * GB)
    expect(await continueAll()).toBe(0)
    await freeSpace(13 * GB)
    expect(await continueAll()).toBe(2)
    expect(await prompts(first)).toEqual(['one', 'two'])
    expect(await prompts(second)).toEqual(['other'])
    expect((await task(first)).disk_wait).toBeNull()
    expect((await task(first)).status).toBe('idle')
    await auditEvents.settled()
    const continued = await sql<{ subject_id: string }[]>`SELECT subject_id FROM audit_event
      WHERE kind = 'task.disk_continued' ORDER BY id`
    expect(continued.map((row) => row.subject_id)).toEqual([first, second])
  })

  it('leaves a running turn alone and queues a message for it', async () => {
    const id = await agent('running')
    sdk.block()
    await runTurn(id, 'hold on')
    await freeSpace(8 * GB)
    expect(await runTurn(id, 'more')).toBe('queued')
    expect((await task(id)).status).toBe('running')
    sdk.release()
    await waitIdle(id)
    expect((await task(id)).disk_wait).toBeNull()
  })

  it('starts no wait for updates when none are waiting', async () => {
    const id = await agent('updates')
    await freeSpace(8 * GB)
    await expect(runAutoTurn(id)).rejects.toThrow('Nothing is waiting')
    expect((await task(id)).status).toBe('idle')
  })

  it('refuses the EA and agents with the reason, and starts no new agent or worktree for anyone', async () => {
    const id = await agent('asked')
    const caller = await task(await agent('caller'))
    await freeSpace(8 * GB)
    const refusal = /under Seti's floor \(8\.0 GB free, under the 10 GB floor\)/
    await expect(asAgent(caller, async () => runTurn(id, 'go'))).rejects.toThrow(refusal)
    expect((await task(id)).status).toBe('idle')
    await expect(startTask({ ...createTaskInput.parse({ prompt: 'go' }), title: 'new' })).rejects.toThrow(refusal)
    const removed = {
      repo_id: 'none',
      repo: 'none',
      dir: path.join(SETI_HOME, 'floor-test-missing'),
      removed: true,
      kept_because: null,
      head: 'abc',
      branch: 'main',
      bytes: null,
    }
    await expect(recreateWorktrees([removed])).rejects.toThrow(refusal)
  })

  it('stops waiting on Stop, and drops what was held', async () => {
    const id = await agent('stop')
    await freeSpace(8 * GB)
    await runTurn(id, 'never')
    await stopTask(id)
    expect((await task(id)).status).toBe('stopped')
    await freeSpace(20 * GB)
    await continueAll()
    expect(await prompts(id)).toEqual([])
  })

  it('goes on after a restart while agents wait, once there is room', async () => {
    const id = await agent('restart')
    await freeSpace(8 * GB)
    await runTurn(id, 'after restart')
    resetFloor()
    await freeSpace(8 * GB)
    expect((await task(id)).status).toBe('waiting')
    expect(await continueAll()).toBe(0)
    resetFloor()
    await freeSpace(20 * GB)
    expect(await continueAll()).toBe(1)
    expect(await prompts(id)).toEqual(['after restart'])
  })
})
