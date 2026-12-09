import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import v8 from 'node:v8'
import { afterAll, describe, expect, it } from 'vitest'
import { StorageJobCancelled, StorageWorker, WORKER_HEAP_MB } from './storage-worker.js'

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'storage-worker-'))
const MB = 1024 * 1024

afterAll(() => {
  fs.rmSync(ROOT, { recursive: true, force: true })
})

/** A stand-in child: a size job on `hog` fills its heap; `slow` never answers; others answer. */
const MISBEHAVING = `
process.on('message', (message) => {
  if (message.type !== 'run') return
  process.send({ type: 'start', id: message.id })
  if (message.job.dir === 'hog') {
    const held = []
    for (;;) held.push(new Array(100000).fill(Math.random()))
  }
  if (message.job.dir === 'slow') return
  process.send({ type: 'done', id: message.id, result: [] })
})
process.on('disconnect', () => process.exit(0))
`

function misbehaving(): URL {
  const file = path.join(ROOT, 'misbehaving.mjs')
  fs.writeFileSync(file, MISBEHAVING)
  return pathToFileURL(file)
}

const heapUsed = () => v8.getHeapStatistics().used_heap_size

const size = (dir: string) =>
  ({ kind: 'size', dir, caps: { entries: 1_000_000, ms: 60_000 }, sliceEntries: null, known: [] }) as const

describe('the storage worker', () => {
  it('walks a tree larger than its own heap cap without raising the server heap', async () => {
    const tree = path.join(ROOT, 'large')
    for (let d = 0; d < 40; d += 1) {
      fs.mkdirSync(path.join(tree, `d${String(d)}`), { recursive: true })
      for (let f = 0; f < 100; f += 1) {
        fs.writeFileSync(path.join(tree, `d${String(d)}`, `f${String(f)}`), 'x')
      }
    }
    for (let big = 0; big < 4; big += 1) {
      fs.writeFileSync(path.join(tree, `sparse-${String(big)}`), '')
      fs.truncateSync(path.join(tree, `sparse-${String(big)}`), (WORKER_HEAP_MB / 2) * MB)
    }
    const worker = new StorageWorker()
    try {
      const before = heapUsed()
      const walked = await worker.run('size large', size(tree), { timeoutMs: 60_000 })
      const grew = heapUsed() - before
      expect(walked.size).toMatchObject({ files: 4004, capped: false })
      expect(walked.size.bytes).toBeGreaterThan(WORKER_HEAP_MB * MB)
      expect(walked.children).toHaveLength(40)
      expect(grew).toBeLessThan(16 * MB)
    } finally {
      worker.stop()
    }
  })

  it('logs a job that runs the worker out of memory by name, fails only it and starts afresh', async () => {
    const lines: string[] = []
    const worker = new StorageWorker({ entry: misbehaving(), heapMb: 32, log: (line) => lines.push(line) })
    try {
      const before = heapUsed()
      await expect(worker.run('size hog', size('hog'), { timeoutMs: 60_000 })).rejects.toThrow(/ran out of memory/)
      expect(heapUsed() - before).toBeLessThan(16 * MB)
      expect(lines.join('')).toMatch(/storage worker: size hog stopped the worker: it ran out of memory \(cap 32 MB\)/)
      await expect(worker.run('claims', { kind: 'born', dirs: [] }, { timeoutMs: 60_000 })).resolves.toEqual([])
    } finally {
      worker.stop()
    }
  })

  it('stops a job past its timeout and cancels one on request', async () => {
    const lines: string[] = []
    const worker = new StorageWorker({ entry: misbehaving(), log: (line) => lines.push(line) })
    try {
      await expect(worker.run('size slow', size('slow'), { timeoutMs: 200 })).rejects.toThrow(/stopped the storage/)
      expect(lines.join('')).toContain('size slow ran past 0.2 s')
      const waiting = worker.run('size slow', size('slow'), { timeoutMs: 60_000 })
      worker.cancel((name) => name === 'size slow')
      await expect(waiting).rejects.toBeInstanceOf(StorageJobCancelled)
      expect(worker.busy).toBe(false)
    } finally {
      worker.stop()
    }
  })
})
