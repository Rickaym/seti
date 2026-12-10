import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { FolderSize } from '@seti/shared'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { walkSize } from './dir-size.js'
import { cachedSize, settled } from './size-cache.js'
import type { StorageJob, WalkedWire } from './storage-worker-protocol.js'
import { storageWorker } from './storage-worker.js'
import { folderSizes } from './store/folder-sizes.js'

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'size-resume-'))
const AT = '2026-12-09T21:00:00.000Z'

afterAll(() => {
  fs.rmSync(ROOT, { recursive: true, force: true })
})

afterEach(() => {
  vi.restoreAllMocks()
})

/** `dirs` folders of 10 files of 10 bytes each. */
function tree(name: string, dirs: number): string {
  const dir = path.join(ROOT, name)
  for (let d = 0; d < dirs; d += 1) {
    fs.mkdirSync(path.join(dir, `d${String(d)}`), { recursive: true })
    for (let f = 0; f < 10; f += 1) {
      fs.writeFileSync(path.join(dir, `d${String(d)}`, `f${String(f)}`), 'x'.repeat(10))
    }
  }
  return dir
}

const sized = (bytes: number, files: number, capped: boolean): FolderSize => ({ bytes, files, capped, measured_at: AT })

describe('a walk cut short', () => {
  it('stops on heap pressure with a floor, and a later walk counts the folders measured since', async () => {
    const dir = tree('cut', 410)
    const cut = await walkSize(dir, { entries: 1_000_000, ms: 60_000, pressed: () => true })
    expect(cut.size.capped).toBe(true)
    expect(cut.size.files).toBeLessThan(4100)

    const known = new Map([['d0', sized(7, 1, false)]])
    const resumed = await walkSize(dir, { entries: 1_000_000, ms: 60_000, pressed: () => false, known })
    expect(resumed.size).toMatchObject({ bytes: 7 + 409 * 100, files: 1 + 409 * 10, capped: false })
    expect(resumed.children.get('d0')).toMatchObject({ bytes: 7, files: 1 })
  })

  it('stops at its time cap with a floor', async () => {
    const dir = tree('slow', 2)
    let now = 0
    const walked = await walkSize(dir, { entries: 1_000_000, ms: 5, pressed: () => false }, () => (now += 1))
    expect(walked.size.capped).toBe(true)
  })

  it("gives urgent work a turn within a slice, and that time is not the walk's", async () => {
    const dir = tree('served', 250)
    let now = 0
    let turns = 0
    const walked = await walkSize(dir, { entries: 1_000_000, ms: 1000, pressed: () => false }, () => now, {
      sliceEntries: 1_000_000,
      rest: async () => Promise.resolve(),
      serve: async () => {
        turns += 1
        now += 10_000
        return Promise.resolve()
      },
    })
    expect(turns).toBeGreaterThanOrEqual(2)
    expect(walked.size.capped).toBe(false)
  })
})

describe('measuring resumes', () => {
  it("keeps a cut walk's floor, walks each folder in it alone, then counts those without walking them", async () => {
    const dir = path.join(ROOT, 'resume')
    fs.mkdirSync(path.join(dir, 'a'), { recursive: true })
    fs.mkdirSync(path.join(dir, 'b'), { recursive: true })
    const jobs: Extract<StorageJob, { kind: 'size' }>[] = []
    let parentWalks = 0
    vi.spyOn(storageWorker, 'run').mockImplementation(async (_name, job) => {
      if (job.kind !== 'size') {
        throw new Error(`unexpected ${job.kind}`)
      }
      jobs.push(job)
      const wire = (size: FolderSize, children: [string, FolderSize][] = [], took = 1): WalkedWire => ({
        size,
        children,
        split: null,
        took_ms: took,
      })
      if (job.dir !== dir) {
        return Promise.resolve(wire(sized(100, 10, false), [], 60_000))
      }
      parentWalks += 1
      return Promise.resolve(
        parentWalks === 1
          ? wire(sized(150, 15, true), [
              ['a', sized(100, 10, true)],
              ['b', sized(50, 5, true)],
            ])
          : wire(sized(200, 20, false)),
      )
    })

    expect(cachedSize(dir)).toBeNull()
    await settled()
    expect(cachedSize(dir)).toMatchObject({ bytes: 150, capped: true })
    expect(jobs.map((job) => job.dir).sort((a, b) => a.localeCompare(b))).toEqual([
      dir,
      path.join(dir, 'a'),
      path.join(dir, 'b'),
    ])
    expect((await folderSizes.all()).find((row) => row.dir === dir)).toMatchObject({ bytes: 150, capped: true })

    const later = Date.now() + 11 * 60_000
    vi.spyOn(Date, 'now').mockReturnValue(later)
    cachedSize(dir, later)
    await settled()
    const resumed = jobs.at(-1)
    expect(resumed?.dir).toBe(dir)
    expect(resumed?.known.map(([name]) => name).sort((a, b) => a.localeCompare(b))).toEqual(['a', 'b'])
    expect(cachedSize(dir, later)).toMatchObject({ bytes: 200, capped: false })
  })
})
