import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { FULL_CAPS, LinkSet, walkSize } from './dir-size.js'
import { growthLine, heapLine, heapPressed, runJob, runningJobs, startHeapWatch } from './heap-watch.js'

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'dir-size-memory-'))
const SERVER = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const MODULE = fileURLToPath(new URL('./dir-size.ts', import.meta.url))

afterAll(() => {
  fs.rmSync(ROOT, { recursive: true, force: true })
})

afterEach(() => {
  vi.useRealTimers()
})

function flat(dir: string, files: number): void {
  fs.mkdirSync(dir, { recursive: true })
  for (let i = 0; i < files; i += 1) {
    fs.closeSync(fs.openSync(path.join(dir, `f${String(i)}.tmp`), 'w'))
  }
}

interface HeapRun {
  files: number
  /** Live heap above the loaded module's, after a full collection, at each pressure check. */
  growth: number[]
}

/** Walks `dir` in a fresh process and samples the walk's own live heap as it goes. */
function walkMeasured(dir: string): HeapRun {
  const script = [
    "import v8 from 'node:v8'",
    `const { walkSize, FULL_CAPS } = await import(${JSON.stringify(MODULE)})`,
    'const live = () => { globalThis.gc(); return v8.getHeapStatistics().used_heap_size }',
    'const before = live()',
    'const growth = []',
    'const pressed = () => { growth.push(live() - before); return false }',
    `const walked = await walkSize(${JSON.stringify(dir)}, { ...FULL_CAPS, pressed })`,
    'process.stdout.write(JSON.stringify({ files: walked.size.files, growth }))',
  ].join('\n')
  const run = spawnSync(process.execPath, ['--expose-gc', '--import', 'tsx', '--input-type=module', '-e', script], {
    cwd: SERVER,
    encoding: 'utf8',
    timeout: 60_000,
  })
  const why = `status ${String(run.status)}, signal ${String(run.signal)}, error ${String(run.error)}`
  expect(run.status, `${why}\nstderr: ${run.stderr.slice(-800)}\nstdout: ${run.stdout.slice(-400)}`).toBe(0)
  return JSON.parse(run.stdout) as HeapRun
}

describe('a walk over a huge folder', () => {
  it('keeps its live heap flat as it goes, since it never holds the whole listing', () => {
    const dir = path.join(ROOT, 'flat')
    flat(dir, 100_000)
    const run = walkMeasured(dir)
    expect(run.files).toBe(100_000)
    expect(run.growth.length).toBeGreaterThan(20)
    // Holding only the 100,000 names already takes about 4 MB.
    expect(Math.max(...run.growth)).toBeLessThan(1024 * 1024)
  }, 90_000)

  it('stops where it is and gives a floor when the heap is under pressure', async () => {
    const dir = path.join(ROOT, 'pressed')
    flat(dir, 5000)
    const pressed = await walkSize(dir, { ...FULL_CAPS, pressed: () => true })
    expect(pressed.size.capped).toBe(true)
    expect(pressed.size.files).toBeLessThan(5000)
    expect((await walkSize(dir, { ...FULL_CAPS, pressed: () => false })).size).toMatchObject({
      files: 5000,
      capped: false,
    })
  })

  it('remembers a bounded number of hard links and still counts each new one', () => {
    const links = new LinkSet(2)
    expect(links.seen(1, 10)).toBe(false)
    expect(links.seen(1, 10)).toBe(true)
    expect(links.seen(2, 10)).toBe(false)
    expect(links.seen(1, 11)).toBe(false)
    expect(links.seen(1, 11)).toBe(false)
    expect(links.size).toBe(2)
  })
})

describe('the heap watch', () => {
  it('logs a fast rise below the warning share, naming the heap spaces that grew most', async () => {
    vi.useFakeTimers()
    const lines: string[] = []
    const GB = 1024 ** 3
    let reading = { used: 0.5 * GB, limit: 4 * GB, spaces: { old_space: 0.4 * GB, large_object_space: 0.1 * GB } }
    const stop = startHeapWatch(
      () => reading,
      (line) => lines.push(line),
      5000,
    )
    await vi.advanceTimersByTimeAsync(5000)
    reading = { used: 1.5 * GB, limit: 4 * GB, spaces: { old_space: 0.6 * GB, large_object_space: 0.9 * GB } }
    await vi.advanceTimersByTimeAsync(5000)
    await vi.advanceTimersByTimeAsync(5000)
    stop()
    vi.useRealTimers()
    expect(lines).toEqual([
      'heap: grew 1.0 GB in 5 s to 1.5 GB of 4.0 GB (large_object_space +0.8 GB, old_space +0.2 GB); ' +
        'no background job is running\n',
    ])
    expect(growthLine(reading, reading, 5000, ['ea index'])).toBe(
      'heap: grew 0.0 GB in 5 s to 1.5 GB of 4.0 GB; running: ea index\n',
    )
  })

  it('reads pressure against the heap limit', () => {
    expect(heapPressed(() => ({ used: 80, limit: 100 }))).toBe(true)
    expect(heapPressed(() => ({ used: 50, limit: 100 }))).toBe(false)
  })

  it('logs one line naming the running jobs when the heap passes the warning share', async () => {
    vi.useFakeTimers()
    const lines: string[] = []
    let used = 10
    const stop = startHeapWatch(
      () => ({ used, limit: 100 }),
      (line) => lines.push(line),
      1000,
    )
    const job = runJob(
      'storage size:/data/big',
      async () =>
        new Promise<void>((resolve) => {
          setTimeout(resolve, 10_000)
        }),
    )
    expect(runningJobs()).toEqual(['storage size:/data/big'])
    used = 70
    await vi.advanceTimersByTimeAsync(3000)
    used = 40
    await vi.advanceTimersByTimeAsync(1000)
    used = 65
    await vi.advanceTimersByTimeAsync(1000)
    await vi.advanceTimersByTimeAsync(10_000)
    await job
    stop()
    expect(lines).toHaveLength(2)
    expect(lines[0]).toContain('running: storage size:/data/big')
    expect(runningJobs()).toEqual([])
  })

  it('says so when no job is running', () => {
    expect(heapLine({ used: 3 * 1024 ** 3, limit: 4 * 1024 ** 3 }, [])).toBe(
      'heap: 3.0 GB of 4.0 GB in use; no background job is running\n',
    )
  })
})
