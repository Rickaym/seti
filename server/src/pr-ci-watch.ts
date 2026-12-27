import type { RuntimeEvent } from '@seti/shared'
import type { WatchedPr } from './github.js'
import { pushesCall } from './pr-self.js'

/** How long after a push its PRs are asked about often, while GitHub registers their checks. */
const PUSH_WATCH_MS = 3 * 60_000
/** Checks still running on a commit after this long are asked about at the usual pace again. */
const RUNNING_MAX_MS = 60 * 60_000
/** A pass has to hold this long, because a quick check can finish before slower ones register. */
const SETTLE_MS = 10_000

/** A head commit and when a poll first saw its checks in the state they are in. */
interface Seen {
  oid: string | null
  since: number
}

const firstSeen = (seen: Seen | undefined, oid: string | null, now: number): Seen =>
  seen?.oid === oid ? seen : { oid, since: now }

/** Remembers which PRs have a CI result on its way, so that only those are asked about often. */
export function createCiWatch() {
  const pushes = new Map<string, number>()
  const running = new Map<string, Seen>()
  const passing = new Map<string, Seen>()

  return {
    /** Forgets every PR that is no longer watched. */
    keep: (urls: readonly string[]) => {
      const watched = new Set(urls)
      for (const seen of [running, passing]) {
        for (const url of [...seen.keys()].filter((key) => !watched.has(key))) {
          seen.delete(url)
        }
      }
    },
    pushed: (taskId: string, now = Date.now()) => {
      pushes.set(taskId, now)
    },
    /** Tasks whose last push is so recent that its checks may only just be starting. */
    pushers: (now: number): string[] => {
      const recent = [...pushes].filter(([, at]) => now - at <= PUSH_WATCH_MS)
      pushes.clear()
      recent.forEach(([taskId, at]) => pushes.set(taskId, at))
      return recent.map(([taskId]) => taskId)
    },
    /** PRs last seen with checks running, or with a pass that has not held long enough yet. */
    unfinished: (now: number): string[] => [
      ...[...running].filter(([, seen]) => now - seen.since <= RUNNING_MAX_MS).map(([url]) => url),
      ...passing.keys(),
    ],
    /**
     * Notes what a poll saw and says whether to report it: all but a pass that is news, until it has
     * held for SETTLE_MS. `passed` is the commit whose pass was reported last.
     */
    settled: (pr: WatchedPr, passed: string | null, now: number): boolean => {
      const open = pr.state === 'open'
      if (open && pr.ci === 'pending') {
        running.set(pr.url, firstSeen(running.get(pr.url), pr.head_oid, now))
      } else {
        running.delete(pr.url)
      }
      if (!open || pr.ci !== 'success' || passed === pr.head_oid) {
        passing.delete(pr.url)
        return true
      }
      const seen = firstSeen(passing.get(pr.url), pr.head_oid, now)
      if (now - seen.since < SETTLE_MS) {
        passing.set(pr.url, seen)
        return false
      }
      passing.delete(pr.url)
      return true
    },
  }
}

export type CiWatch = ReturnType<typeof createCiWatch>

export const ciWatch = createCiWatch()

/** Notes that the task's own agent pushed or opened a PR; a subagent waits for its CI itself. */
export function notePushes(taskId: string, events: readonly RuntimeEvent[], watch: CiWatch = ciWatch): void {
  if (events.some((event) => event.type === 'tool.started' && event.thread === '' && pushesCall(event.call))) {
    watch.pushed(taskId)
  }
}
