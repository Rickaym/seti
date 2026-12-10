import fs from 'node:fs'
import path from 'node:path'
import { walkSize, type Walked } from './dir-size.js'
import { probeDocker } from './docker-engine.js'
import { errorText } from './error-text.js'
import { bornMs, findCandidates, lastChange, reposWithin } from './folder-scans.js'
import { heapPressed } from './heap-watch.js'
import { lastUses, lookAt, unusedIn } from './idle-walk.js'
import type { FromWorker, ScanEntry, StorageJob, ToWorker, WalkedWire } from './storage-worker-protocol.js'

interface Queued {
  id: number
  job: StorageJob
}

/** Safety checks and root scans, which run within a walk's slices too, ahead of every other job. */
const URGENT = new Set<StorageJob['kind']>(['scan', 'repos'])

/** Urgent jobs run every few entries of a walk, short ones in its rests, walks one after another. */
const urgent: Queued[] = []
const quick: Queued[] = []
const walks: Queued[] = []
const cancelled = new Set<number>()
let pumping = false

const send = (message: FromWorker) => {
  process.send?.(message)
}

const wire = (walked: Walked, tookMs: number): WalkedWire => ({
  size: walked.size,
  children: [...walked.children],
  split: walked.split,
  took_ms: tookMs,
})

const sleep = async (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms)
  })

function scan(roots: readonly string[]): ScanEntry[] {
  const found: ScanEntry[] = []
  for (const root of roots) {
    let entries: fs.Dirent[] = []
    try {
      entries = fs.readdirSync(root, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      if (entry.isDirectory() && !entry.name.startsWith('.')) {
        const dir = path.join(root, entry.name)
        found.push({ root, dir, changed_ms: lastChange(dir) })
      }
    }
  }
  return found
}

/** Whether the heap stays pressed once its garbage is collected; garbage is no reason to stop. */
function pressedAfterCollecting(): boolean {
  if (!heapPressed()) {
    return false
  }
  globalThis.gc?.()
  return heapPressed()
}

/** Runs the urgent jobs that came in, then the short ones when `all`. */
async function serve(all: boolean): Promise<void> {
  for (let next = urgent.shift() ?? (all ? quick.shift() : undefined); next !== undefined;) {
    await runOne(next)
    next = urgent.shift() ?? (all ? quick.shift() : undefined)
  }
}

/** Rests as long as the walk asks, running the jobs that came in meanwhile first. */
async function restServing(ms: number): Promise<void> {
  const until = Date.now() + ms
  await serve(true)
  const left = until - Date.now()
  if (left > 0) {
    await sleep(left)
  }
}

async function walk(id: number, job: Extract<StorageJob, { kind: 'size' }>): Promise<WalkedWire> {
  const started = Date.now()
  let rested = 0
  const caps = {
    ...job.caps,
    pressed: () => cancelled.has(id) || pressedAfterCollecting(),
    known: new Map(job.known),
    ...(job.split === undefined ? {} : { split: job.split }),
  }
  const resting = async (run: () => Promise<void>) => {
    const from = Date.now()
    await run()
    rested += Date.now() - from
  }
  const pacing =
    job.sliceEntries === null
      ? null
      : {
          sliceEntries: job.sliceEntries,
          rest: async (ms: number) => resting(async () => restServing(ms)),
          serve: async () => resting(async () => serve(false)),
          onSlice: (partial: Walked) => {
            send({ type: 'slice', id, walked: wire(partial, Date.now() - started - rested) })
          },
        }
  const walked = await walkSize(job.dir, caps, Date.now, pacing)
  return wire(walked, Date.now() - started - rested)
}

async function perform({ id, job }: Queued): Promise<unknown> {
  const stop = () => cancelled.has(id) || pressedAfterCollecting()
  switch (job.kind) {
    case 'size':
      return walk(id, job)
    case 'scan':
      return scan(job.roots)
    case 'born':
      return job.dirs.map(bornMs)
    case 'repos':
      return reposWithin(job.dir)
    case 'candidates':
      return findCandidates(job.inside, job.from)
    case 'unused':
      return unusedIn(job.ask, stop)
    case 'look':
      return lookAt(job.target, stop)
    case 'used':
      return lastUses(job.dirs, job.use, stop)
    case 'docker':
      return probeDocker(job.socket, job.timeoutMs)
  }
}

async function runOne(queued: Queued): Promise<void> {
  if (cancelled.delete(queued.id)) {
    return
  }
  send({ type: 'start', id: queued.id })
  try {
    send({ type: 'done', id: queued.id, result: await perform(queued) })
  } catch (e) {
    send({ type: 'failed', id: queued.id, error: errorText(e) })
  } finally {
    cancelled.delete(queued.id)
  }
}

async function pump(): Promise<void> {
  if (pumping) {
    return
  }
  pumping = true
  try {
    const take = () => urgent.shift() ?? quick.shift() ?? walks.shift()
    for (let next = take(); next !== undefined; next = take()) {
      await runOne(next)
    }
  } finally {
    pumping = false
  }
}

function push(queued: Queued): void {
  const { job } = queued
  if (job.kind === 'size' && job.sliceEntries !== null) {
    walks.push(queued)
  } else if (URGENT.has(job.kind)) {
    urgent.push(queued)
  } else {
    quick.push(queued)
  }
}

process.on('message', (message: ToWorker) => {
  if (message.type === 'cancel') {
    cancelled.add(message.id)
    return
  }
  push({ id: message.id, job: message.job })
  void pump()
})
process.on('disconnect', () => {
  process.exit(0)
})
