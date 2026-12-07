import { Worker } from 'node:worker_threads'
import { errorText } from './error-text.js'

/** How often the main thread marks that its event loop still turns. */
const BEAT_MS = 1000
/** A loop stalled this long gets a line naming where the main thread is. */
const BLOCKED_MS = 10_000
/** While the stall lasts, the line repeats at most this often, since the place may move. */
const REPEAT_MS = 30_000

export interface LoopWatchOptions {
  blockedMs?: number
  repeatMs?: number
  /** Flags the worker starts with; tests pass a loader, the server's own flags serve otherwise. */
  execArgv?: string[]
  /** Slot 0 holds the last beat in seconds, slot 1 turns 1 once the watch runs, slot 2 counts lines. */
  shared?: Int32Array
}

export interface BlockedFrame {
  name: string
  url: string
  line: number
}

const shortUrl = (url: string) => {
  const at = url.lastIndexOf('/src/')
  return at === -1 ? url.replace(/^file:\/\//, '') : url.slice(at + 1)
}

/** The line a stalled loop logs: how long, where the main thread is, and the process's memory. */
export function blockLine(seconds: number, frames: readonly BlockedFrame[], rssBytes: number): string {
  const where =
    frames.length === 0
      ? 'an unknown place'
      : frames
          .map(
            (frame) =>
              `${frame.name === '' ? '(anonymous)' : frame.name} (${shortUrl(frame.url)}:${String(frame.line)})`,
          )
          .join(' < ')
  const gb = (rssBytes / 1024 ** 3).toFixed(1)
  return `heap: the event loop has been blocked ${String(seconds)} s at ${where}; ${gb} GB resident\n`
}

/**
 * Watches the main thread's event loop from a worker thread. A loop that stalls, such as a
 * synchronous job that allocates without end, cannot log for itself, so the worker pauses the
 * main thread through the inspector, writes where it is to stderr and lets it go on. Returns a
 * stop.
 */
export function startLoopWatch(options: LoopWatchOptions = {}): () => void {
  const shared = options.shared ?? new Int32Array(new SharedArrayBuffer(12))
  const mark = () => {
    Atomics.store(shared, 0, Math.floor(Date.now() / 1000))
  }
  mark()
  const timer = setInterval(mark, BEAT_MS)
  timer.unref()
  const worker = new Worker(new URL('./loop-watch-worker.ts', import.meta.url), {
    workerData: { shared, blockedMs: options.blockedMs ?? BLOCKED_MS, repeatMs: options.repeatMs ?? REPEAT_MS },
    ...(options.execArgv === undefined ? {} : { execArgv: options.execArgv }),
    stdout: false,
    stderr: false,
  })
  worker.unref()
  worker.on('error', (e: unknown) => {
    process.stderr.write(`loop watch: stopped: ${errorText(e)}\n`)
  })
  return () => {
    clearInterval(timer)
    void worker.terminate()
  }
}
