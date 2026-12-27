import { GITHUB_KINDS, type GitHubKind, type RuntimeEvent } from '@seti/shared'
import type { NamedWrite } from './outward-push.js'

/** How long a call's grant may outlive its start when its end never arrives. */
const CALL_CAP_MS = 60 * 60 * 1000

/**
 * Who let an open call run: the user's answer to it, the user's own allow rule, or neither, as
 * the classifier or a built-in. Only the first two let a merge or destructive change through.
 */
export type Ruled = 'answer' | 'rule' | null

/** The writes an open call of the agent names, and who let it run. */
interface CallGrant {
  writes: readonly NamedWrite[]
  ruled: Ruled
  until: number
}

/** A write the proxy holds, as a grant reads it: its kinds, repository and pull request. */
export interface HeldWrite {
  kinds: readonly GitHubKind[]
  repo: string | null
  pr?: number | null
}

/** What a grant must carry: any call that names the write, a ruled one, or the user's answer. */
export type GrantNeed = 'any' | 'ruled' | 'answered'

const RANK: Readonly<Record<Exclude<Ruled, null>, number>> = { rule: 1, answer: 2 }

/** The stronger of two decisions about one call: an answer over a rule over neither. */
const stronger = (a: Ruled, b: Ruled | undefined): Ruled => {
  const rank = (one: Ruled | undefined) => (one === null || one === undefined ? 0 : RANK[one])
  return rank(a) >= rank(b) ? a : (b ?? null)
}

const ORDINARY = new Set<string>(GITHUB_KINDS)

/** Whether a kind needs a call the user's rule or answer let run: a merge or a destructive change. */
const needsRuled = (kind: GitHubKind) => !ORDINARY.has(kind)

/** The writes each agent's open calls name, by call id; a call's end takes its grant away. */
const calls = new Map<string, Map<string, CallGrant>>()

const same = (a: string | null, b: string | null) => a !== null && b !== null && a.toLowerCase() === b.toLowerCase()

/**
 * Grants the writes a call the agent may run names, until the call ends. A call read again keeps
 * the stronger decision, and the writes it was first granted when it names none now.
 */
export function grantCall(
  taskId: string,
  callId: string,
  { writes, ruled }: { writes: readonly NamedWrite[]; ruled: Ruled },
  now = Date.now(),
): void {
  const open = calls.get(taskId) ?? new Map<string, CallGrant>()
  const before = open.get(callId)
  const named = writes.length === 0 ? (before?.writes ?? []) : writes
  if (named.length === 0) {
    return
  }
  open.set(callId, { writes: named, ruled: stronger(ruled, before?.ruled), until: before?.until ?? now + CALL_CAP_MS })
  calls.set(taskId, open)
}

/** Whether the pull requests agree: a merge only for the one the command names, by number. */
const samePr = (named: NamedWrite, kind: GitHubKind, held: HeldWrite) =>
  kind === 'merge'
    ? named.pr !== undefined && named.pr === held.pr
    : named.pr === undefined || held.pr === undefined || held.pr === null || named.pr === held.pr

const covers = (named: NamedWrite, kind: GitHubKind, held: HeldWrite) =>
  (named.kind === kind || (named.kind === '*' && ORDINARY.has(kind))) &&
  (named.repo === null || same(named.repo, held.repo)) &&
  samePr(named, kind, held)

const meets = (ruled: Ruled, need: GrantNeed) =>
  need === 'any' || (need === 'ruled' ? ruled !== null : ruled === 'answer')

/**
 * Whether a call's grant covers every kind of the write, decided as a kind needs it: the user's
 * answer whatever the kind when that is needed, else a ruled call for the kinds that need one.
 */
const grantCovers = (grant: CallGrant, held: HeldWrite, need: GrantNeed) =>
  held.kinds.every(
    (kind) =>
      ((need !== 'answered' && !needsRuled(kind)) || meets(grant.ruled, need)) &&
      grant.writes.some((named) => covers(named, kind, held)),
  )

/**
 * The open call of the agent whose grant covers the write: by default one the user's rule or
 * answer let run where a merge or destructive change needs it, `answered` for the user's answer
 * only, `any` for the call that names it whoever let it run; null for none.
 */
export function coveringCall(
  taskId: string,
  held: HeldWrite,
  need: GrantNeed = 'ruled',
  now = Date.now(),
): string | null {
  for (const [callId, grant] of calls.get(taskId) ?? []) {
    if (grant.until > now && grantCovers(grant, held, need)) {
      return callId
    }
  }
  return null
}

/** Ends the grants of calls that ended; a turn's end ends every call of the turn. */
export function followCallGrants(taskId: string, events: readonly RuntimeEvent[]): void {
  const open = calls.get(taskId)
  if (open === undefined) {
    return
  }
  for (const event of events) {
    if (event.type === 'tool.ended') {
      open.delete(event.callId)
    } else if (event.type === 'turn.ended') {
      open.clear()
    }
  }
  if (open.size === 0) {
    calls.delete(taskId)
  }
}

/** Forgets the call grants of an agent whose session closed. */
export function forgetCallGrants(taskId: string): void {
  calls.delete(taskId)
}
