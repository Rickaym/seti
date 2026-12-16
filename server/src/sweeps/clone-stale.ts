import path from 'node:path'
import type { Task } from '@seti/shared'
import { shortUnsaved } from '../git-state.js'
import { within } from '../path-within.js'
import { staleClones, type StaleCloneRow } from '../store/stale-clones.js'
import type { FoundCheckout, SweepBase } from './clone-places.js'
import { DAY_MS } from './uses.js'

/** `clone_stale`: a clone its agent keeps this long is listed for the agent to clear. */
const CLONE_STALE_MS = 7 * DAY_MS

/** Why a clone only its agent can clear stays: its PR is open, it has none yet, or unsaved work. */
export type StaleWhy = { kind: 'pr open' } | { kind: 'no pr' } | { kind: 'unsaved'; reason: string }

function keptWords(why: StaleWhy): string {
  if (why.kind === 'unsaved') {
    return shortUnsaved(why.reason)
  }
  return why.kind === 'pr open' ? 'open pull request' : 'no pull request'
}

/**
 * Each agent's clones older than `clone_stale` that only it can clear, gathered while the sweep
 * judges them; an agent's list is saved once every one of its folders was judged tonight, so a
 * cut sweep keeps the last full list. Only clones in the agent's own root are listed.
 */
export class StaleClones {
  private readonly lists = new Map<string, StaleCloneRow[]>()
  private readonly left = new Map<string, number>()
  private readonly night: string
  private readonly now: () => number

  constructor(bases: readonly SweepBase[], night: string, now: () => number) {
    this.night = night
    this.now = now
    for (const base of bases) {
      if (base.owner !== null) {
        this.left.set(base.owner.id, (this.left.get(base.owner.id) ?? 0) + 1)
      }
    }
  }

  /** Notes a clone kept tonight, when it lies in its agent's root and is old enough. */
  note(checkout: FoundCheckout, owner: Task | null, why: StaleWhy): void {
    if (owner === null || typeof owner.root !== 'string' || checkout.born === null) {
      return
    }
    if (this.now() - checkout.born < CLONE_STALE_MS || !within(checkout.dir, owner.root)) {
      return
    }
    const row = { path: path.relative(owner.root, checkout.dir), kept: keptWords(why), born_ms: checkout.born }
    this.lists.set(owner.id, [...(this.lists.get(owner.id) ?? []), row])
  }

  /** Marks a base judged to its end, and saves its agent's list once all of its bases are. */
  async judged(base: SweepBase): Promise<void> {
    if (base.owner === null) {
      return
    }
    const left = (this.left.get(base.owner.id) ?? 1) - 1
    this.left.set(base.owner.id, left)
    if (left === 0) {
      await staleClones.replace(base.owner.id, this.night, this.lists.get(base.owner.id) ?? [])
    }
  }
}
