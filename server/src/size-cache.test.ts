import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { BackgroundMemo, memosSettled } from './background-memo.js'
import { cachedSize, settled } from './size-cache.js'
import { storageOverview } from './storage-overview.js'
import { storageWorker } from './storage-worker.js'

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'size-cache-'))

afterAll(() => {
  fs.rmSync(ROOT, { recursive: true, force: true })
})

function tree(name: string): string {
  const dir = path.join(ROOT, name)
  for (let f = 0; f < 20; f += 1) {
    fs.mkdirSync(path.join(dir, `d${String(f % 4)}`), { recursive: true })
    fs.writeFileSync(path.join(dir, `d${String(f % 4)}`, `f${String(f)}`), 'x'.repeat(100))
  }
  return dir
}

const sizeJobs = () => storageWorker.sent.get('size') ?? 0

describe('sizes read while polled', () => {
  it('starts one walk however often a folder is read', async () => {
    const dir = tree('polled')
    const before = sizeJobs()
    for (let read = 0; read < 100; read += 1) {
      cachedSize(dir)
    }
    await settled()
    expect(sizeJobs() - before).toBe(1)
    for (let read = 0; read < 100; read += 1) {
      expect(cachedSize(dir)).toMatchObject({ bytes: 2000, files: 20, capped: false })
    }
    await settled()
    expect(sizeJobs() - before).toBe(1)
  })

  it('polled 100 times, Storage walks nothing it walked already', async () => {
    for (let round = 0; round < 4; round += 1) {
      await Promise.all(Array.from({ length: 25 }, async () => storageOverview()))
      await settled()
    }
    const before = sizeJobs()
    const reads = await Promise.all(Array.from({ length: 100 }, async () => storageOverview()))
    await settled()
    expect(sizeJobs()).toBe(before)
    expect(reads.at(-1)?.measuring).toBe(false)
  })

  it('works a failing value out once per interval however often it is read', async () => {
    const memo = new BackgroundMemo<number>('failing', 60_000)
    const compute = vi.fn(async () => Promise.reject(new Error('no')))
    for (let read = 0; read < 100; read += 1) {
      expect(memo.get('key', compute)).toBeNull()
      await memosSettled()
    }
    expect(compute).toHaveBeenCalledTimes(1)
  })

  it('keeps sizes across a restart without walking again', async () => {
    const dir = tree('restart')
    cachedSize(dir)
    await settled()
    const measured = cachedSize(dir)
    expect(measured).toMatchObject({ bytes: 2000, capped: false })

    vi.resetModules()
    const restarted = await import('./size-cache.js')
    const { storageWorker: fresh } = await import('./storage-worker.js')
    expect(restarted.cachedSize(dir)).toBeNull()
    await restarted.settled()
    expect(restarted.cachedSize(dir)).toEqual(measured)
    expect(restarted.cachedSize(path.join(dir, 'd0'))).toMatchObject({ bytes: 500, files: 5 })
    await restarted.settled()
    expect(fresh.sent.get('size') ?? 0).toBe(0)
  })
})
