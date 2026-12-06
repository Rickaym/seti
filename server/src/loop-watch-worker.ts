import fs from 'node:fs'
import { Session } from 'node:inspector/promises'
import { workerData } from 'node:worker_threads'
import { blockLine, type BlockedFrame } from './loop-watch.js'

interface WatchData {
  shared: Int32Array
  blockedMs: number
  repeatMs: number
}

const FRAMES = 8
const CHECK_MS = 1000

const data = workerData as WatchData

/** Pauses the main thread for a moment and reads its top frames. */
async function mainFrames(): Promise<BlockedFrame[]> {
  const session = new Session()
  session.connectToMainThread()
  try {
    await session.post('Debugger.enable')
    const paused = new Promise<BlockedFrame[]>((resolve) => {
      session.once('Debugger.paused', (message) => {
        resolve(
          message.params.callFrames.slice(0, FRAMES).map((frame) => ({
            name: frame.functionName,
            url: frame.url,
            line: frame.location.lineNumber + 1,
          })),
        )
      })
    })
    await session.post('Debugger.pause')
    const frames = await paused
    await session.post('Debugger.resume')
    await session.post('Debugger.disable')
    return frames
  } finally {
    session.disconnect()
  }
}

let reportedAt = 0
let checking = false

async function check(): Promise<void> {
  const stalledMs = Date.now() - Atomics.load(data.shared, 0) * 1000
  if (stalledMs < data.blockedMs) {
    reportedAt = 0
    return
  }
  if (reportedAt !== 0 && Date.now() - reportedAt < data.repeatMs) {
    return
  }
  reportedAt = Date.now()
  const frames = await mainFrames().catch(() => [])
  // The main thread relays a worker's stderr, and it is the one that is stuck.
  fs.writeSync(2, blockLine(Math.round(stalledMs / 1000), frames, process.memoryUsage.rss()))
  Atomics.add(data.shared, 2, 1)
}

setInterval(() => {
  if (checking) {
    return
  }
  checking = true
  void check().finally(() => {
    checking = false
  })
}, CHECK_MS)
Atomics.store(data.shared, 1, 1)
Atomics.notify(data.shared, 1)
