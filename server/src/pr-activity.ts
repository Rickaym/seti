import type { PrSnapshot } from './pr-events.js'

const sameIds = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((id, index) => id === b[index])

/** A push, a review, a comment, a check result, a conflict or a new state since the last poll. */
function changed(previous: PrSnapshot, next: PrSnapshot): boolean {
  return (
    previous.state !== next.state ||
    previous.conflicting !== next.conflicting ||
    previous.head?.oid !== next.head?.oid ||
    previous.ci?.oid !== next.ci?.oid ||
    previous.ci?.state !== next.ci?.state ||
    !sameIds(previous.review_ids, next.review_ids) ||
    !sameIds(previous.comment_ids, next.comment_ids)
  )
}

/**
 * The next snapshot with when the PR last changed and when others last posted on it; `asked` is
 * true when a review or comment new since `previous` came from someone other than Seti's agents.
 */
export function withActivity(
  previous: PrSnapshot | undefined,
  next: PrSnapshot,
  asked: boolean,
  now: number,
): PrSnapshot {
  const at = new Date(now).toISOString()
  const active = previous === undefined || changed(previous, next) ? at : previous.active_at
  const askedAt = asked ? at : previous?.asked_at
  return {
    ...next,
    ...(active === undefined ? {} : { active_at: active }),
    ...(askedAt === undefined ? {} : { asked_at: askedAt }),
  }
}
