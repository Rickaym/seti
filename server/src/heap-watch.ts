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
  /** Bytes in use per V8 heap space, which tells big strings and arrays from many small objects. */
  spaces?: Record<string, number>
}

/** Growth within one watch interval that gets its own line, below the warning share too. */
const GROWTH_LINE_BYTES = 512 * 1024 ** 2

const readHeap = (): HeapReading => {
  const stats = v8.getHeapStatistics()
  const spaces = Object.fromEntries(
    v8.getHeapSpaceStatistics().map((space) => [space.space_name, space.space_used_size]),
  )
  return { used: stats.used_heap_size, limit: stats.heap_size_limit, spaces }
}

/** Whether the heap is so full that a background job should stop and keep what it has. */
export function heapPressed(read: () => HeapReading = readHeap): boolean {
  const { used, limit } = read()
  return used >= limit * PRESSURE_SHARE
}

const gb = (bytes: number) => `${(bytes / 1024 ** 3).toFixed(1)} GB`

const jobsText = (jobs: readonly string[]) =>
  jobs.length === 0 ? 'no background job is running' : `running: ${jobs.join(', ')}`

/** The line a heap past the warning share logs, naming the jobs running. */
export function heapLine({ used, limit }: HeapReading, jobs: readonly string[]): string {
  return `heap: ${gb(used)} of ${gb(limit)} in use; ${jobsText(jobs)}\n`
}

/** The line a fast rise logs: how much, the heap spaces that took most of it, and the jobs. */
export function growthLine(before: HeapReading, after: HeapReading, everyMs: number, jobs: readonly string[]): string {
  const grown = Object.entries(after.spaces ?? {})
    .map(([name, bytes]) => ({ name, grew: bytes - (before.spaces?.[name] ?? 0) }))
    .filter((space) => space.grew > 0)
    .toSorted((a, b) => b.grew - a.grew)
    .slice(0, 2)
    .map((space) => `${space.name} +${gb(space.grew)}`)
  const where = grown.length === 0 ? '' : ` (${grown.join(', ')})`
  const seconds = String(Math.round(everyMs / 1000))
  return `heap: grew ${gb(after.used - before.used)} in ${seconds} s to ${gb(after.used)} of ${gb(after.limit)}${where}; ${jobsText(jobs)}\n`
}

/**
 * Watches the heap: one line when it passes the warning share, and one for each interval it
 * grows fast in, naming what grew. A loop too blocked to get here is named by the loop watch.
 * Returns a stop.
 */
export function startHeapWatch(
  read: () => HeapReading = readHeap,
  log: (line: string) => void = (line) => process.stderr.write(line),
  everyMs = WATCH_MS,
): () => void {
  let warned = false
  let last: HeapReading | null = null
  const check = () => {
    const reading = read()
    if (last !== null && reading.used - last.used >= GROWTH_LINE_BYTES) {
      log(growthLine(last, reading, everyMs, runningJobs()))
    }
    last = reading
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
