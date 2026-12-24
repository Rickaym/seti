import type { RuntimeEvent } from '@seti/shared'

/** How long a rule's note waits for its call's server to ask, at most. */
const KEEP_MS = 10 * 60_000

/** An Allow rule the user keeps in Seti, as the audit names it. */
interface StoredAllow {
  id: number
  text: string
  scope: 'global' | 'agent'
}

/** The rule that let a call run unasked, and the call itself, decided again when it is used. */
export interface RuleNote {
  rule: StoredAllow
  tool: string
  input: Record<string, unknown>
}

/** Rule notes of each task's running calls, by call id, with when each was taken. */
const notes = new Map<string, Map<string, RuleNote & { at: number }>>()

/** Notes the user's Allow rule that lets this call run, so its server's confirmation can say yes. */
export function noteRuleAllowed(taskId: string, callId: string, note: RuleNote): void {
  if (callId === '') {
    return
  }
  const now = Date.now()
  const calls = notes.get(taskId) ?? new Map<string, RuleNote & { at: number }>()
  for (const [id, kept] of calls) {
    if (now - kept.at > KEEP_MS) {
      calls.delete(id)
    }
  }
  calls.set(callId, { ...note, at: now })
  notes.set(taskId, calls)
}

/** Forgets one call's note: the call ended, or the runtime asked about it, so no rule ran it. */
export function dropRuleAllowed(taskId: string, callId: string): void {
  const calls = notes.get(taskId)
  calls?.delete(callId)
  if (calls?.size === 0) {
    notes.delete(taskId)
  }
}

/** The note of the rule that let this call run, or null; it answers one confirmation only. */
export function takeRuleAllowed(taskId: string, callId: string): RuleNote | null {
  const kept = notes.get(taskId)?.get(callId)
  dropRuleAllowed(taskId, callId)
  if (kept === undefined || Date.now() - kept.at > KEEP_MS) {
    return null
  }
  return { rule: kept.rule, tool: kept.tool, input: kept.input }
}

/** Forgets every rule note of a task whose turn ended or was stopped, or whose session closed. */
export function forgetRuleNotes(taskId: string): void {
  notes.delete(taskId)
}

/** Consumes the note of each call that ends, and every note of the task when its turn ends. */
export function followRuleNotes(taskId: string, events: readonly RuntimeEvent[]): void {
  for (const event of events) {
    if (event.type === 'tool.ended') {
      dropRuleAllowed(taskId, event.callId)
    } else if (event.type === 'turn.ended') {
      forgetRuleNotes(taskId)
    }
  }
}
