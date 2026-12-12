import fs from 'node:fs'
import { needsYou, type Task } from '@seti/shared'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { asAgent } from './access.js'
import { messages, tasks } from './db.js'
import { resetFloor } from './disk-floor.js'
import { continueDue, type LimitPace } from './limit-waker.js'
import {
  admitTurn,
  checkMemory,
  memoryDreamRefusal,
  memoryFloor,
  memoryFromMeminfo,
  memoryLevels,
  resetMemory,
  TURN_BYTES,
} from './memory-floor.js'
import { endSession, runTurn } from './runner.js'
import { auditEvents } from './store/audit.js'
import { diskWaits } from './store/disk-waits.js'
import { stopTask } from './task-transcript.js'
import { waitIdle } from './wait-idle.js'

const sdk = await vi.hoisted(async () => {
  const { FakeSdk, fakeAssistant, fakeResult } = await import('./fake-sdk.js')
  const fake = new FakeSdk(async function* () {
    await Promise.resolve()
    yield fakeAssistant('Done.')
    yield fakeResult()
  })
  return { query: fake.query }
})

vi.mock('@anthropic-ai/claude-agent-sdk', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  query: sdk.query,
}))

const GB = 1024 ** 3
const MEMORY_FILE = process.env.SETI_TEST_MEMORY_FILE ?? ''
/** A 64 GB host: its floor is 6.4 GB and turns start again at 7.68 GB. */
const TOTAL = 64 * GB
const { floor: FLOOR, clear: CLEAR } = memoryLevels(TOTAL)
const created: string[] = []

/** Sets the host's available memory as the server's meminfo reader sees it, then reads it. */
async function available(bytes: number): Promise<void> {
  fs.writeFileSync(MEMORY_FILE, JSON.stringify({ available: bytes, total: TOTAL }))
  await checkMemory()
}

async function agent(name: string): Promise<string> {
  const id = `memory-${name}-${String(created.length + 1)}`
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

const latest = async (kind: Parameters<typeof auditEvents.latest>[0]) => {
  await auditEvents.settled()
  return (await auditEvents.latest(kind)) ?? null
}

beforeEach(async () => {
  resetFloor()
  resetMemory()
  await diskWaits.setUnder(null)
  await available(48 * GB)
})

afterAll(async () => {
  fs.writeFileSync(MEMORY_FILE, JSON.stringify({ available: 48 * GB, total: TOTAL }))
  for (const id of created) {
    await endSession(id)
  }
})

describe('the memory floor', () => {
  it('sits at a tenth of the host or 2 GB, whichever is more, with a fifth more to start again', () => {
    expect(memoryLevels(100 * GB)).toEqual({ floor: 10 * GB, clear: 12 * GB })
    expect(memoryLevels(10 * GB)).toEqual({ floor: 2 * GB, clear: Math.round(2.4 * GB) })
  })

  it('reads MemAvailable from meminfo, and admits every turn where there is none to read', async () => {
    const text = 'MemTotal:       65833752 kB\nMemFree:        15849432 kB\nMemAvailable:   56218192 kB\n'
    expect(memoryFromMeminfo(text)).toEqual({ available: 56218192 * 1024, total: 65833752 * 1024 })
    expect(memoryFromMeminfo('MemTotal:       65833752 kB\n')).toBeNull()
    await checkMemory({ read: async () => Promise.resolve(null) })
    expect(memoryFloor()).toMatchObject({ under: false, available_bytes: null })
    expect(await admitTurn(TURN_BYTES)).toBe(true)
  })

  it('goes under below the floor, stays under until memory passes the margin, and is audited', async () => {
    const at = (gb: number) => ({ read: async () => Promise.resolve({ available: gb * GB, total: TOTAL }) })
    await checkMemory(at(7))
    expect(memoryFloor().under).toBe(false)
    await checkMemory(at(6))
    expect(memoryFloor()).toMatchObject({ under: true, floor_bytes: FLOOR, clear_bytes: CLEAR })
    expect((await latest('system.memory_floor_crossed'))?.detail).toMatchObject({ available_bytes: 6 * GB })
    await checkMemory(at(7))
    expect(memoryFloor().under).toBe(true)
    await checkMemory(at(8))
    expect(memoryFloor().under).toBe(false)
    expect((await latest('system.memory_floor_cleared'))?.detail).toMatchObject({ available_bytes: 8 * GB })
  })
})

describe('a turn under the memory floor', () => {
  it('starts as before while memory has room', async () => {
    const id = await agent('roomy')
    expect(await runTurn(id, 'go')).toBe('started')
    await waitIdle(id)
    expect((await task(id)).disk_wait).toBeNull()
  })

  it('waits with the reason outside Needs you, and starts by itself once memory is back past the margin', async () => {
    const id = await agent('waits')
    await available(5 * GB)
    expect(await runTurn(id, 'one')).toBe('held')
    expect(await runTurn(id, 'two')).toBe('held')
    const waiting = await task(id)
    expect(waiting.status).toBe('waiting')
    expect(needsYou(waiting.status)).toBe(false)
    expect(waiting.disk_wait).toMatchObject({ resource: 'memory', messages: 2, free_bytes: 5 * GB, floor_bytes: CLEAR })
    expect(memoryFloor().waiting.map((w) => w.id)).toEqual([id])
    expect((await latest('task.memory_held'))?.subject_id).toBe(id)

    await available(7 * GB)
    expect(await continueAll()).toBe(0)
    expect(await prompts(id)).toEqual([])
    await available(9 * GB)
    expect(await continueAll()).toBe(1)
    expect(await prompts(id)).toEqual(['one', 'two'])
    expect((await task(id)).disk_wait).toBeNull()
    expect(memoryFloor().waiting).toEqual([])
    expect((await latest('task.memory_continued'))?.detail).toMatchObject({ reason: 'memory_room', messages: 2 })
  })

  it("holds the EA's and agents' words too, and starts the user's turns first, one per turn of room", async () => {
    const automatic = await agent('automatic')
    const user = await agent('user')
    const caller = await task(await agent('caller'))
    await available(5 * GB)
    expect(await asAgent(caller, async () => runTurn(automatic, 'from an agent'))).toBe('held')
    expect(await runTurn(user, 'from the user')).toBe('held')
    expect(memoryFloor().waiting.map((w) => w.id)).toEqual([user, automatic])

    await available(CLEAR + 0.5 * GB)
    expect(await continueAll()).toBe(1)
    expect(await prompts(user)).toEqual(['from the user'])
    expect(await prompts(automatic)).toEqual([])
    expect((await task(automatic)).disk_wait).toMatchObject({
      resource: 'memory',
      free_bytes: CLEAR + 0.5 * GB,
      floor_bytes: CLEAR + TURN_BYTES,
    })
    expect(memoryDreamRefusal()).toBe('Turns that wait for memory start first.')

    resetMemory()
    await available(CLEAR + 0.5 * GB)
    expect(await continueAll()).toBe(1)
    expect(await prompts(automatic)).toEqual(['from an agent'])
    expect(memoryDreamRefusal()).toBeNull()
  })

  it('stops waiting on Stop, drops what was held and is audited as a memory wait', async () => {
    const id = await agent('stop')
    await available(5 * GB)
    await runTurn(id, 'never')
    await stopTask(id)
    expect((await task(id)).status).toBe('stopped')
    expect((await latest('task.stopped'))?.detail).toMatchObject({ memory_wait: true })
    await available(20 * GB)
    await continueAll()
    expect(await prompts(id)).toEqual([])
  })

  it('keeps dreams back while memory is under the floor', async () => {
    await available(5 * GB)
    expect(memoryDreamRefusal()).toMatch(/^Available memory is under Seti's floor \(5\.0 GB free, needs 7\.7 GB\)/)
  })
})
