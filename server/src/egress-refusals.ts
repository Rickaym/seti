const FLUSH_MS = 5000

/** The most refused hosts one agent's transcript names; refusals of further hosts go unreported. */
export const MAX_REFUSED_HOSTS = 20

/**
 * Counts a task's refused hosts on the node and reports each: the first refusal at once, then
 * the running count at most every few seconds while refusals go on, so retries never flood it.
 */
export function refusalReporter<T = string>(
  report: (what: T, count: number) => void,
  keyOf: (what: T) => string = String,
): (what: T) => void {
  const counts = new Map<string, { count: number; timer: NodeJS.Timeout | null }>()
  return (what) => {
    const key = keyOf(what)
    const seen = counts.get(key)
    if (seen === undefined) {
      if (counts.size < MAX_REFUSED_HOSTS) {
        counts.set(key, { count: 1, timer: null })
        report(what, 1)
      }
      return
    }
    seen.count += 1
    seen.timer ??= setTimeout(() => {
      seen.timer = null
      report(what, seen.count)
    }, FLUSH_MS).unref()
  }
}
