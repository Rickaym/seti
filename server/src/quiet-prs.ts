import {
  QUIET_PR_DISMISS_MS,
  QUIET_PR_MS,
  UNANSWERED_PR_MS,
  type QuietPr,
  type QuietPrCause,
  type Task,
} from '@seti/shared'
import { audit } from './audit.js'
import { HttpError } from './http.js'
import { prWatch, type QuietLink } from './store/pr-watch.js'

/** What the rule reads of an agent: a resting agent is idle, asks nothing and is not blocked. */
export type QuietAgent = Pick<Task, 'status' | 'archived_at' | 'asking' | 'blocked'>

const later = (a: string, b: string | null) => (b !== null && Date.parse(b) > Date.parse(a) ? b : a)

function causeOf(link: QuietLink): QuietPrCause {
  if (link.snapshot.ci?.state === 'failure') {
    return 'checks'
  }
  const asked = link.snapshot.asked_at
  const answered = link.turn_ended_at
  return asked !== undefined && (answered === null || Date.parse(asked) > Date.parse(answered)) ? 'review' : 'quiet'
}

/** The link's PR when it is open, not dismissed and quiet past its threshold; null otherwise. */
function quietOf(link: QuietLink, now: number): QuietPr | null {
  if (link.snapshot.state !== 'open' || (link.quiet_until !== null && Date.parse(link.quiet_until) > now)) {
    return null
  }
  const since = later(link.snapshot.active_at ?? link.linked_at, link.turn_ended_at)
  const cause = causeOf(link)
  const threshold = cause === 'quiet' ? QUIET_PR_MS : UNANSWERED_PR_MS
  return now - Date.parse(since) >= threshold ? { url: link.pr_url, since, cause } : null
}

/**
 * The resting agent's open PR quiet the longest: no push, review, comment, check or turn of its
 * agent for three days, or one day while a review, comment or failing check waits on an answer.
 */
export function quietPrOf(agent: QuietAgent, links: readonly QuietLink[], now: number): QuietPr | null {
  if (agent.status !== 'idle' || agent.archived_at !== null || agent.asking || agent.blocked !== null) {
    return null
  }
  return links
    .map((link) => quietOf(link, now))
    .filter((quiet) => quiet !== null)
    .reduce<QuietPr | null>(
      (oldest, quiet) => (oldest === null || Date.parse(quiet.since) < Date.parse(oldest.since) ? quiet : oldest),
      null,
    )
}

/** Every agent's polled PR links, by agent id. */
export async function quietLinksByTask(): Promise<Map<string, QuietLink[]>> {
  const byTask = new Map<string, QuietLink[]>()
  for (const link of await prWatch.quietLinks()) {
    byTask.set(link.task_id, [...(byTask.get(link.task_id) ?? []), link])
  }
  return byTask
}

/** Hides the agent's forgotten PR for a week, as the user's action. */
export async function dismissQuietPr(task: Pick<Task, 'id' | 'title'>, url: string, now = Date.now()): Promise<void> {
  const until = new Date(now + QUIET_PR_DISMISS_MS).toISOString()
  if (!(await prWatch.quietUntil(task.id, url, until))) {
    throw new HttpError(404, 'That pull request is not linked to this agent')
  }
  await audit.record({
    actor: 'user',
    kind: 'task.quiet_pr_dismissed',
    subject_type: 'task',
    subject_id: task.id,
    summary: `Dismissed the quiet PR ${url} of task "${task.title}" for a week`,
    detail: { title: task.title, url, until },
  })
}
