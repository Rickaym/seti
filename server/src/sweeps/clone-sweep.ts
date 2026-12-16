import fs from 'node:fs'
import type { Task } from '@seti/shared'
import { busyReason } from '../busy-dirs.js'
import { tasks } from '../db.js'
import { errorText } from '../error-text.js'
import { folderUnsavedWork } from '../git-state.js'
import { within } from '../path-within.js'
import { cleanRefusal } from '../storage-clean.js'
import { cloneSweep, type SweepRow } from '../store/clone-sweep.js'
import { NO_TRASH, removeClone, slimClone } from './clone-act.js'
import {
  CLONE_IDLE_MS,
  changedRecently,
  finishedBasis,
  idleSince,
  mainCheckoutReason,
  stepFor,
  type KeptWhy,
} from './clone-judge.js'
import { checkoutsIn, cloneHead, sweepBases, type FoundCheckout, type SweepBase } from './clone-places.js'
import { heldMerged, heldPrs, prsOf, prStateOf, type CloneHead, type HeldPr } from './clone-prs.js'
import { StaleClones, type StaleWhy } from './clone-stale.js'
import { DAY_MS, lastUses, sweepJob } from './uses.js'

export interface SweepInput {
  night: string
  /** When the sweep stops, as epoch milliseconds; the next night goes on where it stopped. */
  deadline: number
  now?: () => number
}

/** Whether the sweep stopped at its deadline, and how many repositories it judged. */
export interface SweepOutcome {
  cut: boolean
  judged: number
}

interface Sweep {
  night: string
  deadline: number
  now: () => number
  all: Task[]
  held: HeldPr[]
  rows: Map<string, SweepRow>
  /** Every checkout found tonight, which the main-checkout rule compares. */
  checkouts: FoundCheckout[]
  stale: StaleClones
}

type Verdict =
  /** Not finished; `stale` says why its agent keeps it, null for a main or working checkout. */
  | { kind: 'open'; stale: StaleWhy | null }
  | { kind: 'kept'; why: KeptWhy; reason: string }
  | { kind: 'finished'; basis: string; reason: string; changed: number }

const kept = (why: KeptWhy, reason: string): Verdict => ({ kind: 'kept', why, reason })

/** The agent given the folder as a directory or repository of its own, as Seti records it. */
function givenTo(dir: string, all: readonly Task[]): string | null {
  const owner = all.find((task) => [...task.dirs, ...task.repos.map((repo) => repo.dir)].some((p) => within(p, dir)))
  return owner === undefined ? null : `agent "${owner.title}" was given it, so it is a main checkout`
}

/** The agent working in the folder, by its recorded working directory. */
function workingIn(dir: string, all: readonly Task[]): string | null {
  const user = all.find((task) => within(task.cwd, dir))
  return user === undefined ? null : `it is the working directory of agent "${user.title}"`
}

const changedAt = async (dir: string) => (await lastUses([dir], 'changed', sweepJob(`changed ${dir}`)))[0] ?? 0

function basisText(basis: string, prs: readonly HeldPr[]): string {
  const url = prs.find((pr) => pr.state === basis)?.url ?? ''
  if (basis === 'merged') {
    return `its PR ${url} merged`
  }
  return basis === 'closed'
    ? `its PR ${url} closed`
    : `it has no PR and nothing in it changed for ${String(CLONE_IDLE_MS / DAY_MS)} days`
}

/** Why a finished clone must stay: in use, a main checkout, changed lately or unsaved work. */
async function keepRule(sweep: Sweep, checkout: FoundCheckout, changed: number, head: CloneHead) {
  const main = givenTo(checkout.dir, sweep.all) ?? mainCheckoutReason(checkout, head, sweep.checkouts)
  if (main !== null) {
    return kept('main checkout', main)
  }
  if (changedRecently(changed, sweep.now(), sweep.rows.get(checkout.dir)?.own_change_ms ?? null)) {
    return kept('changed today', 'it changed in the last 24 hours')
  }
  const busy = workingIn(checkout.dir, sweep.all) ?? (await busyReason(checkout.dir))
  if (busy !== null) {
    return kept('in use', busy)
  }
  const unsaved = await folderUnsavedWork(checkout.dir, heldMerged(sweep.held), checkout.repos)
  return unsaved === null ? null : kept('unsaved work', unsaved)
}

/** A clone whose work goes on, listed for its agent unless on its default branch or worked in. */
function openVerdict(checkout: FoundCheckout, head: CloneHead, prOpen: boolean, owner: Task | null): Verdict {
  const onDefault = head.branch !== null && head.defaults.includes(head.branch)
  const workedIn = owner !== null && within(owner.cwd, checkout.dir)
  return { kind: 'open', stale: onDefault || workedIn ? null : { kind: prOpen ? 'pr open' : 'no pr' } }
}

/** Whether the clone's work is finished and nothing keeps it, from what Seti holds and git says. */
async function judge(sweep: Sweep, checkout: FoundCheckout, owner: Task | null): Promise<Verdict> {
  const working = owner === null ? null : cleanRefusal(owner)
  if (working !== null) {
    return kept('in use', working)
  }
  const head = await cloneHead(checkout.dir)
  const prs = prsOf(head, sweep.held)
  const changed = await changedAt(checkout.dir)
  const state = prStateOf(prs)
  const idle = idleSince(changed, sweep.rows.get(checkout.dir)?.own_change_ms ?? null)
  const basis = finishedBasis(state, idle, sweep.now())
  if (basis === null) {
    return openVerdict(checkout, head, state === 'open', owner)
  }
  const keep = await keepRule(sweep, checkout, changed, head)
  return keep ?? { kind: 'finished', basis, reason: basisText(basis, prs), changed }
}

const result = (sweep: Sweep, checkout: FoundCheckout) => ({
  night: sweep.night,
  task_id: checkout.owner,
  path: checkout.dir,
})

/** Slims a finished clone on its first night, waits, then removes it once it stayed finished. */
async function act(sweep: Sweep, checkout: FoundCheckout, verdict: Extract<Verdict, { kind: 'finished' }>) {
  const step = stepFor(sweep.rows.get(checkout.dir), sweep.night, verdict.changed, sweep.now())
  if (step === 'slim') {
    const slimmed = await slimClone(checkout, sweep.all, verdict.reason, sweep.night)
    await cloneSweep.finished(checkout.dir, sweep.night, await changedAt(checkout.dir))
    if (slimmed.folders.length > 0) {
      const done = {
        action: 'slimmed',
        why: verdict.basis,
        bytes: slimmed.bytes,
        folders: slimmed.folders.length,
      } as const
      await cloneSweep.record({ ...result(sweep, checkout), ...done, reason: verdict.reason })
    }
    return
  }
  if (step === 'wait') {
    return
  }
  const removed = await removeClone(checkout, sweep.all, verdict.reason, sweep.night)
  if ('refusal' in removed) {
    await cloneSweep.reset(checkout.dir)
    const refused = { action: 'kept', why: 'in use', bytes: 0, folders: 0, reason: removed.refusal } as const
    await cloneSweep.record({ ...result(sweep, checkout), ...refused })
    return
  }
  await cloneSweep.forget([...sweep.rows.keys()].filter((dir) => within(dir, checkout.dir)))
  const done = { action: 'removed', why: verdict.basis, bytes: removed.bytes, folders: 1 } as const
  await cloneSweep.record({ ...result(sweep, checkout), ...done, reason: `${verdict.reason}; ${NO_TRASH}` })
}

/** Why the clone's agent alone can clear it, from tonight's verdict; null when it need not. */
function staleWhy(verdict: Verdict): StaleWhy | null {
  if (verdict.kind === 'open') {
    return verdict.stale
  }
  return verdict.kind === 'kept' && verdict.why === 'unsaved work' ? { kind: 'unsaved', reason: verdict.reason } : null
}

async function sweepOne(sweep: Sweep, checkout: FoundCheckout, owner: Task | null): Promise<void> {
  const verdict = await judge(sweep, checkout, owner).catch((e: unknown) => kept('not checked', errorText(e)))
  const stale = staleWhy(verdict)
  if (stale !== null) {
    sweep.stale.note(checkout, owner, stale)
  }
  if (verdict.kind === 'finished') {
    await act(sweep, checkout, verdict)
    return
  }
  await cloneSweep.reset(checkout.dir)
  if (verdict.kind === 'kept') {
    const row = { action: 'kept', why: verdict.why, bytes: 0, folders: 0, reason: verdict.reason } as const
    await cloneSweep.record({ ...result(sweep, checkout), ...row })
  }
}

/** Bases never looked at first, then the longest unseen, so a cut sweep goes on next night. */
function inTurn(bases: readonly SweepBase[], rows: ReadonlyMap<string, SweepRow>): SweepBase[] {
  const seen = (base: SweepBase) => rows.get(base.inside.base)?.checked_at ?? ''
  return bases.toSorted((a, b) => {
    const order = seen(a).localeCompare(seen(b))
    return order === 0 ? a.inside.base.localeCompare(b.inside.base) : order
  })
}

/** Drops what the sweep kept about folders that are gone. */
async function forgetGone(rows: ReadonlyMap<string, SweepRow>): Promise<void> {
  const gone: string[] = []
  for (const dir of rows.keys()) {
    if (
      !(await fs.promises.stat(dir).then(
        () => true,
        () => false,
      ))
    ) {
      gone.push(dir)
    }
  }
  await cloneSweep.forget(gone)
}

/**
 * One night's sweep of finished clones in the covered agents' own folders and in orphans: it
 * finds every repository first, then judges them base by base, the longest unseen first, until
 * its deadline; each base it finished is marked, so a cut sweep goes on there next night.
 */
export async function sweepClones(input: SweepInput): Promise<SweepOutcome> {
  const now = input.now ?? Date.now
  const rows = await cloneSweep.rows()
  await forgetGone(rows)
  const bases = inTurn(await sweepBases(), rows)
  const sweep: Sweep = {
    night: input.night,
    deadline: input.deadline,
    now,
    all: await tasks.listAll(),
    held: await heldPrs(),
    rows,
    checkouts: [],
    stale: new StaleClones(bases, input.night, now),
  }
  const found = new Map<SweepBase, FoundCheckout[]>()
  for (const base of bases) {
    if (now() >= sweep.deadline) {
      break
    }
    const checkouts = await checkoutsIn(base, now()).catch(() => [])
    found.set(base, checkouts)
    sweep.checkouts.push(...checkouts)
  }
  let judged = 0
  for (const base of bases) {
    const deepestFirst = (found.get(base) ?? []).toSorted((a, b) => b.dir.length - a.dir.length)
    for (const checkout of deepestFirst) {
      if (now() >= sweep.deadline) {
        return { cut: true, judged }
      }
      await sweepOne(sweep, checkout, base.owner)
      judged += 1
    }
    if (found.has(base)) {
      await cloneSweep.checked(base.inside.base, new Date(now()).toISOString())
      await sweep.stale.judged(base)
    }
  }
  return { cut: found.size < bases.length, judged }
}
