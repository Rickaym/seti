import type { RuntimeEvent } from '@seti/shared'
import type { NamedWrite } from './outward-push.js'

/** How long a call's grant may outlive its start when its end never arrives. */
const CALL_CAP_MS = 60 * 60 * 1000

/**
 * The writes an open call of the agent names. `ruled` marks a call the user's own rule or answer
 * let run, which alone lets a merge or a push to the default branch through.
 */
interface CallGrant {
  writes: readonly NamedWrite[]
  ruled: boolean
  until: number
}

/** A write the proxy holds, as a grant reads it: its kind and repository, null where unknown. */
export interface HeldWrite {
  kind: NamedWrite['kind']
  repo: string | null
}

/** The writes each agent's open calls name, by call id; a call's end takes its grant away. */
const calls = new Map<string, Map<string, CallGrant>>()

const same = (a: string | null, b: string | null) => a !== null && b !== null && a.toLowerCase() === b.toLowerCase()

/** Grants the writes a call the agent may run names, until the call ends; a ruled call stays so. */
export function grantCall(
  taskId: string,
  callId: string,
  { writes, ruled }: { writes: readonly NamedWrite[]; ruled: boolean },
  now = Date.now(),
): void {
  if (writes.length === 0) {
    return
  }
  const open = calls.get(taskId) ?? new Map<string, CallGrant>()
  const before = open.get(callId)
  open.set(callId, { writes, ruled: ruled || before?.ruled === true, until: now + CALL_CAP_MS })
  calls.set(taskId, open)
}

const covers = (named: NamedWrite, held: HeldWrite) =>
  named.kind === held.kind && (named.repo === null || same(named.repo, held.repo))

/** The open call of the agent that names the write, `ruled` when it must be; null for none. */
export function coveringCall(taskId: string, held: HeldWrite, ruled: boolean, now = Date.now()): string | null {
  for (const [callId, grant] of calls.get(taskId) ?? []) {
    if (grant.until > now && (grant.ruled || !ruled) && grant.writes.some((named) => covers(named, held))) {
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
