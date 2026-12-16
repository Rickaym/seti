import type { LinkedPrState } from '@seti/shared'
import type { SweepRow } from '../store/clone-sweep.js'
import { DAY_MS } from './uses.js'

/** `clone_idle`: a clone with no PR counts as finished once nothing changed in it this long. */
export const CLONE_IDLE_MS = 14 * DAY_MS
/** `clone_quiet`: a clone that changed this recently stays, whatever its PR. */
const CLONE_QUIET_MS = DAY_MS
/** `clone_slim_wait`: nights a slimmed clone stays finished before it is removed whole. */
const CLONE_SLIM_NIGHTS = 3
/** Each night's run starts somewhere in a four-hour window, so its wait may be this much short. */
const SLIM_SLACK_MS = 6 * 60 * 60_000
/** A change this close to the sweep's own mark is the mark itself, as filesystems round times. */
const MARK_SLACK_MS = 1000

/** Why a clone's work is finished: its PR merged or closed, or it has no PR and lay idle. */
export type FinishedBasis = 'merged' | 'closed' | 'idle'

/** Why a finished clone stays, as the dream log counts it. */
export type KeptWhy = 'unsaved work' | 'in use' | 'main checkout' | 'changed today' | 'not checked'

/** What the sweep does with a finished clone tonight. */
export type CloneStep = 'slim' | 'wait' | 'remove'

/**
 * Why the clone's work is finished, or null while it is not: a held PR of its branch merged or
 * closed, or no PR at all and no change for `clone_idle`. An open PR is never finished.
 */
export function finishedBasis(state: LinkedPrState | null, changedMs: number, at: number): FinishedBasis | null {
  if (state === 'merged' || state === 'closed') {
    return state
  }
  return state === null && at - changedMs >= CLONE_IDLE_MS ? 'idle' : null
}

/** Whether the clone's last change is the mark of the sweep's own slim. */
const ownMark = (changedMs: number, ownChangeMs: number | null) =>
  ownChangeMs !== null && changedMs <= ownChangeMs + MARK_SLACK_MS

/** Whether the clone changed within `clone_quiet`, not counting the mark of the sweep's own slim. */
export function changedRecently(changedMs: number, at: number, ownChangeMs: number | null): boolean {
  return !ownMark(changedMs, ownChangeMs) && at - changedMs < CLONE_QUIET_MS
}

/**
 * The change `clone_idle` counts from: none when the last change is the sweep's own slim, since
 * the clone was idle long enough at that slim, so the slim never starts the idle wait over.
 */
export const idleSince = (changedMs: number, ownChangeMs: number | null): number =>
  ownMark(changedMs, ownChangeMs) ? 0 : changedMs

const nightMs = (night: string) => Date.parse(`${night}T00:00:00Z`)

/** Whole nights from one night's date to another's. */
export const nightsBetween = (from: string, to: string): number => Math.round((nightMs(to) - nightMs(from)) / DAY_MS)

/**
 * A finished clone's step: slimmed on the first night it is finished, or again when it changed
 * since the sweep slimmed it, and removed whole once it stayed finished `clone_slim_wait` nights,
 * and as long by the clock, so a night named in another zone never shortens the wait. A slim
 * whose time was not kept waits one night more.
 */
export function stepFor(row: SweepRow | undefined, night: string, changedMs: number, at: number): CloneStep {
  if (row?.finished_night === null || row?.finished_night === undefined) {
    return 'slim'
  }
  if (row.own_change_ms === null || changedMs > row.own_change_ms + MARK_SLACK_MS) {
    return 'slim'
  }
  const nights = nightsBetween(row.finished_night, night)
  if (row.slimmed_at === null) {
    return nights > CLONE_SLIM_NIGHTS ? 'remove' : 'wait'
  }
  const waited = at - Date.parse(row.slimmed_at)
  return nights >= CLONE_SLIM_NIGHTS && waited >= CLONE_SLIM_NIGHTS * DAY_MS - SLIM_SLACK_MS ? 'remove' : 'wait'
}

/** One checkout as the main-checkout rule reads it. */
export interface Checkout {
  dir: string
  /** The agent whose folders hold it; null for a folder no agent owns. */
  owner: string | null
  /** Its origin's repository; null when it names none. */
  repository: string | null
  /** When the folder was made; null where the filesystem keeps no birth time. */
  born: number | null
  /** Found only by the search inside an agent's work folder and /tmp entries, below its root's own. */
  deep?: boolean
}

const isOlder = (a: Checkout, b: Checkout) =>
  a.born === null || b.born === null ? false : a.born < b.born || (a.born === b.born && a.dir < b.dir)

/**
 * Why the checkout is its owner's main checkout of its repository, or null. It is when its HEAD
 * is on its repository's default branch, or it is the oldest checkout of that repository among
 * its owner's folders (folders no agent owns count as one owner); a deeper checkout never takes
 * that from one its root's own search finds. An unknown age may be the oldest, so it counts too.
 */
export function mainCheckoutReason(
  checkout: Checkout,
  head: { branch: string | null; defaults: readonly string[] },
  all: readonly Checkout[],
): string | null {
  if (head.branch !== null && head.defaults.includes(head.branch)) {
    return `it is on ${head.branch}, its repository's default branch, so it is a main checkout`
  }
  if (checkout.repository === null) {
    return null
  }
  if (checkout.born === null) {
    return 'its age is unknown, so it may be the main checkout of its repository'
  }
  const peers = all.filter(
    (other) =>
      other !== checkout &&
      other.owner === checkout.owner &&
      other.repository === checkout.repository &&
      (checkout.deep === true || other.deep !== true),
  )
  if (peers.some((other) => other.born === null)) {
    return 'another checkout of its repository has no known age, so this may be the main checkout'
  }
  return peers.some((other) => isOlder(other, checkout))
    ? null
    : `it is the oldest checkout of ${checkout.repository} here, so it is the main checkout`
}
