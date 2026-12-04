import v8 from 'node:v8'

/** Past this share of the heap limit the watch names the jobs running, once per rise. */
const WARN_SHARE = 0.6
/** Under this share the watch warns again on the next rise. */
const REARM_SHARE = 0.5
/** Past this share background walks stop where they are and keep a floor. */
const PRESSURE_SHARE = 0.75
const WATCH_MS = 5000

const running = new Map<number, string>()
let nextJob = 1

/** Runs a background job under `name`, so a heap warning can say what was running. */
export async function runJob<T>(name: string, run: () => Promise<T>): Promise<T> {
  const id = nextJob
  nextJob += 1
  running.set(id, name)
  try {
    return await run()
  } finally {
    running.delete(id)
  }
}

/** The names of the background jobs running now. */
export const runningJobs = (): string[] => [...running.values()]

export interface HeapReading {
  used: number
  limit: number
}

const readHeap = (): HeapReading => {
  const stats = v8.getHeapStatistics()
  return { used: stats.used_heap_size, limit: stats.heap_size_limit }
}

/** Whether the heap is so full that a background job should stop and keep what it has. */
export function heapPressed(read: () => HeapReading = readHeap): boolean {
  const { used, limit } = read()
  return used >= limit * PRESSURE_SHARE
}

const gb = (bytes: number) => `${(bytes / 1024 ** 3).toFixed(1)} GB`

/** The line a heap past the warning share logs, naming the jobs running. */
export function heapLine({ used, limit }: HeapReading, jobs: readonly string[]): string {
  const what = jobs.length === 0 ? 'no background job is running' : `running: ${jobs.join(', ')}`
  return `heap: ${gb(used)} of ${gb(limit)} in use; ${what}\n`
}

/** Watches the heap and logs one line when it passes the warning share; returns a stop. */
export function startHeapWatch(
  read: () => HeapReading = readHeap,
  log: (line: string) => void = (line) => process.stderr.write(line),
  everyMs = WATCH_MS,
): () => void {
  let warned = false
  const check = () => {
    const reading = read()
    if (!warned && reading.used >= reading.limit * WARN_SHARE) {
      warned = true
      log(heapLine(reading, runningJobs()))
    } else if (warned && reading.used < reading.limit * REARM_SHARE) {
      warned = false
    }
  }
  const timer = setInterval(check, everyMs)
  timer.unref()
  return () => {
    clearInterval(timer)
  }
}
