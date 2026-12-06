import type { EgressWrite, RuntimeEvent } from '@seti/shared'
import type { NamedWrite } from './outward-push.js'

/** How long a call's grant may outlive its start when its end never arrives. */
const CALL_CAP_MS = 60 * 60 * 1000

/** How long the user's Allow once waits for the write it allowed. */
export const ONCE_MS = 10 * 60 * 1000

interface CallGrant {
  writes: readonly NamedWrite[]
  until: number
}

interface OnceGrant {
  write: string
  until: number
}

/** A write as the user saw it: host, method, path and the refs a push updates. */
export const writeKey = (write: EgressWrite) =>
  [write.host, write.method, write.path.toLowerCase(), ...write.refs.toSorted((a, b) => a.localeCompare(b, 'en'))].join(
    ' ',
  )

/** The writes each agent's open calls name, by call id; a call's end takes its grant away. */
const calls = new Map<string, Map<string, CallGrant>>()
/** Writes the user allowed once, each used by one write. */
const once = new Map<string, OnceGrant[]>()

const same = (a: string | null, b: string | null) => a !== null && b !== null && a.toLowerCase() === b.toLowerCase()

/** Grants the writes a call the agent may run names, until the call ends. */
export function grantCall(taskId: string, callId: string, writes: readonly NamedWrite[], now = Date.now()): void {
  if (writes.length === 0) {
    return
  }
  const open = calls.get(taskId) ?? new Map<string, CallGrant>()
  open.set(callId, { writes, until: now + CALL_CAP_MS })
  calls.set(taskId, open)
}

/** Grants the one write the user saw, sent again, as their Allow once does. */
export function grantOnce(taskId: string, write: EgressWrite, now = Date.now()): void {
  once.set(taskId, [...(once.get(taskId) ?? []), { write: writeKey(write), until: now + ONCE_MS }])
}

/** Whether a call's write covers this one: same kind, its repository or any, or GraphQL's none. */
const callCovers = (named: NamedWrite, write: EgressWrite) =>
  named.kind === write.kind && (named.repo === null || write.repo === null || same(named.repo, write.repo))

/** What lets the write through: an open call that names it, the user's Allow once, or nothing. */
export function takeGrant(taskId: string, write: EgressWrite, now = Date.now()): 'call' | 'once' | null {
  for (const grant of calls.get(taskId)?.values() ?? []) {
    if (grant.until > now && grant.writes.some((named) => callCovers(named, write))) {
      return 'call'
    }
  }
  const live = (once.get(taskId) ?? []).filter((grant) => grant.until > now)
  const key = writeKey(write)
  const at = live.findIndex((grant) => grant.write === key)
  if (at !== -1) {
    live.splice(at, 1)
  }
  once.set(taskId, live)
  return at === -1 ? null : 'once'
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

/** Forgets the call grants of an agent whose session closed; an Allow once waits for its time. */
export function forgetCallGrants(taskId: string): void {
  calls.delete(taskId)
}
