import fs from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { JobLane, memosSettled } from './background-memo.js'
import { SCRATCH_ROOT } from './config.js'
import { removeOrphans } from './storage-orphans.js'
import { storageOverview } from './storage-overview.js'
import { storageWorker } from './storage-worker.js'

const MONTH_AGO = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)

afterEach(() => {
  vi.restoreAllMocks()
})

/** A month-old folder in the work root that no agent owns. */
function orphan(name: string): string {
  const dir = path.join(SCRATCH_ROOT, name)
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'output.log'), 'x'.repeat(3000))
  for (const entry of [path.join(dir, 'output.log'), dir]) {
    fs.utimesSync(entry, MONTH_AGO, MONTH_AGO)
  }
  return dir
}

/** Size walks that never end, as on a host with millions of files; `repos` waits for `release`. */
function slowHost() {
  const run = storageWorker.run.bind(storageWorker)
  let release: () => void = () => undefined
  const released = new Promise<void>((resolve) => {
    release = resolve
  })
  const sizes = { started: 0 }
  vi.spyOn(storageWorker, 'run').mockImplementation(async (name, job, options) => {
    if (job.kind === 'size') {
      sizes.started += 1
      return new Promise(() => undefined)
    }
    if (job.kind === 'repos') {
      await released
    }
    return run(name, job, options)
  })
  return { release, sizes }
}

const find = async (dir: string) => (await storageOverview()).orphans.find((entry) => entry.path === dir)

describe('orphans on a host whose sizes take hours', () => {
  it('lists each orphan, says it is being checked, then lets it go without a size', async () => {
    const dir = orphan('left-behind-slow')
    const { release, sizes } = slowHost()

    await storageOverview()
    await vi.waitFor(async () => {
      expect(await find(dir)).toMatchObject({ checking: true, size: null })
    })
    release()
    await memosSettled()

    const listed = await find(dir)
    expect(listed).toMatchObject({ kept: null, checking: false, size: null })
    expect((await storageOverview()).unmeasured).toBeGreaterThan(0)

    const walks = sizes.started
    const result = await removeOrphans([dir])
    expect(result.removed).toEqual([{ path: dir, bytes: null }])
    expect(fs.existsSync(dir)).toBe(false)
    expect(sizes.started).toBe(walks)
  })

  it('checks only the orphans a removal names', async () => {
    const named = orphan('named-orphan')
    const other = orphan('other-orphan')
    const checked: string[] = []
    const run = storageWorker.run.bind(storageWorker)
    vi.spyOn(storageWorker, 'run').mockImplementation(async (name, job, options) => {
      if (job.kind === 'repos') {
        checked.push(job.dir)
      }
      return run(name, job, options)
    })

    const result = await removeOrphans([named])

    expect(result.removed.map((removed) => removed.path)).toEqual([named])
    expect(checked).toEqual([named])
    expect(fs.existsSync(other)).toBe(true)
  })
})

describe('a lane of background jobs', () => {
  it('runs jobs scheduled one by one side by side, up to its width', async () => {
    const lane = new JobLane(2)
    let release: () => void = () => undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const started: string[] = []
    for (const key of ['a', 'b', 'c']) {
      lane.schedule(key, async () => {
        started.push(key)
        await gate
      })
    }
    await vi.waitFor(() => {
      expect(started).toEqual(['a', 'b'])
    })
    release()
    await lane.settled()
    expect(started).toEqual(['a', 'b', 'c'])
    expect(lane.busy).toBe(false)
  })
})
