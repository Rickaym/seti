import type { LinkedPrState } from '@seti/shared'
import { z } from 'zod'
import type { MergedPrCheck } from '../merged-prs.js'
import type { PrSnapshot } from '../pr-events.js'
import { prListStore } from '../store/pr-list.js'
import { prWatch } from '../store/pr-watch.js'

/** A PR as Seti already holds it: the PR observer's last poll, or the login's open PR list. */
export interface HeldPr {
  url: string
  /** `owner/repo` in lower case. */
  slug: string
  state: LinkedPrState
  /** The branch it merges from, where Seti recorded it. */
  ref: string | null
  /** Head commits Seti saw on it: its head, and the commits its CI or a conflict was read on. */
  oids: string[]
}

/** What a clone says of itself that ties it to a PR. */
export interface CloneHead {
  /** The GitHub repositories its remotes name, `owner/repo`. */
  slugs: readonly string[]
  /** Its checked-out branch; null when HEAD is detached. */
  branch: string | null
  /** Its HEAD commit; null in a repository with no commit. */
  head: string | null
  /** The branches that count as its repository's default. */
  defaults: readonly string[]
}

const PR_URL = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/\d+/i

/** The `owner/repo` of a GitHub PR's URL in lower case, or null for any other URL. */
const slugOfPr = (url: string): string | null => PR_URL.exec(url)?.[1]?.toLowerCase() ?? null

/** A polled PR as the clone sweep reads it; null when its URL is no GitHub PR. */
export function heldFromSnapshot(url: string, snapshot: PrSnapshot): HeldPr | null {
  const slug = slugOfPr(url)
  if (slug === null) {
    return null
  }
  const oids = [snapshot.head?.oid, snapshot.ci?.oid, snapshot.conflict?.head].filter(
    (oid): oid is string => typeof oid === 'string' && oid !== '',
  )
  return { url, slug, state: snapshot.state, ref: snapshot.head?.ref ?? null, oids }
}

const listed = z.object({
  prs: z.array(z.object({ url: z.string(), head_ref: z.string() })),
})

/** The open PRs of the stored PR list; none when it is missing or of another shape. */
export function heldFromList(payload: string): HeldPr[] {
  let parsed: unknown
  try {
    parsed = JSON.parse(payload)
  } catch {
    return []
  }
  const list = listed.safeParse(parsed)
  if (!list.success) {
    return []
  }
  return list.data.prs.flatMap((row) => {
    const slug = slugOfPr(row.url)
    return slug === null ? [] : [{ url: row.url, slug, state: 'open' as const, ref: row.head_ref, oids: [] }]
  })
}

/** Every PR Seti holds, read from its own tables; no call goes to GitHub. */
export async function heldPrs(): Promise<HeldPr[]> {
  const polled = (await prWatch.allSnapshots()).flatMap((row) => {
    try {
      const held = heldFromSnapshot(row.pr_url, JSON.parse(row.snapshot) as PrSnapshot)
      return held === null ? [] : [held]
    } catch {
      return []
    }
  })
  const list = await prListStore.read()
  return [...polled, ...(list === undefined ? [] : heldFromList(list.payload))]
}

/** The held PRs of the clone's repository whose branch is its branch or whose head is its HEAD. */
export function prsOf(clone: CloneHead, held: readonly HeldPr[]): HeldPr[] {
  const slugs = new Set(clone.slugs.map((slug) => slug.toLowerCase()))
  const branch = clone.branch !== null && !clone.defaults.includes(clone.branch) ? clone.branch : null
  return held.filter(
    (pr) =>
      slugs.has(pr.slug) &&
      ((branch !== null && pr.ref === branch) || (clone.head !== null && pr.oids.includes(clone.head))),
  )
}

/** What the PRs make of a clone: open while any is open, else merged or closed; null with none. */
export function prStateOf(prs: readonly HeldPr[]): LinkedPrState | null {
  for (const state of ['open', 'merged', 'closed'] as const) {
    if (prs.some((pr) => pr.state === state)) {
      return state
    }
  }
  return null
}

/** The unsaved-work rule's question about a merged PR, answered from the PRs Seti holds. */
export const heldMerged =
  (held: readonly HeldPr[]): MergedPrCheck =>
  async (slugs, sha) => {
    const wanted = new Set(slugs.map((slug) => slug.toLowerCase()))
    return Promise.resolve(held.some((pr) => pr.state === 'merged' && wanted.has(pr.slug) && pr.oids.includes(sha)))
  }
