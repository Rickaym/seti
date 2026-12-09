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

/** Short jobs run first and in a walk's rests; background walks run one after another. */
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

/** Rests as long as the walk asks, running the short jobs that came in meanwhile first. */
async function restServing(ms: number): Promise<void> {
  const until = Date.now() + ms
  for (let next = quick.shift(); next !== undefined; next = quick.shift()) {
    await runOne(next)
  }
  const left = until - Date.now()
  if (left > 0) {
    await sleep(left)
  }
}

async function walk(id: number, job: Extract<StorageJob, { kind: 'size' }>): Promise<WalkedWire> {
  const started = Date.now()
  let rested = 0
  const caps = { ...job.caps, pressed: () => cancelled.has(id) || heapPressed() }
  const pacing =
    job.sliceEntries === null
      ? null
      : {
          sliceEntries: job.sliceEntries,
          rest: async (ms: number) => {
            const from = Date.now()
            await restServing(ms)
            rested += Date.now() - from
          },
          onSlice: (partial: Walked) => {
            send({ type: 'slice', id, walked: wire(partial, Date.now() - started - rested) })
          },
        }
  const walked = await walkSize(job.dir, caps, Date.now, pacing)
  return wire(walked, Date.now() - started - rested)
}

async function perform({ id, job }: Queued): Promise<unknown> {
  const stop = () => cancelled.has(id) || heapPressed()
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
      return findCandidates(job.inside)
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
    for (let next = quick.shift() ?? walks.shift(); next !== undefined; next = quick.shift() ?? walks.shift()) {
      await runOne(next)
    }
  } finally {
    pumping = false
  }
}

process.on('message', (message: ToWorker) => {
  if (message.type === 'cancel') {
    cancelled.add(message.id)
    return
  }
  const background = message.job.kind === 'size' && message.job.sliceEntries !== null
  ;(background ? walks : quick).push({ id: message.id, job: message.job })
  void pump()
})
process.on('disconnect', () => {
  process.exit(0)
})
