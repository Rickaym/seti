import { plainActionLine, type AuditedCall, type AuditedState } from '@seti/shared'

const STATE_WORDS: Record<AuditedState, string> = {
  running: 'Running',
  done: 'Done',
  failed: 'Failed',
  stopped: 'Did not run',
  unknown: 'No result seen',
}

const merged = (call: AuditedCall) =>
  call.branch !== null && call.prs.length > 0 && call.prs.every((pr) => pr.state === 'merged')

/** How the call ended, in a few words: a merge names the branch it went into. */
export function endWords(call: AuditedCall): string {
  if (merged(call)) {
    return `Merged into ${call.branch ?? ''}`
  }
  const into = call.branch === null ? '' : `, into ${call.branch}`
  return `${STATE_WORDS[call.state]}${into}`
}

/** What the call did, in one line: its plain words, else its tool and summary. */
export function didWords({ plain, tool_name, summary }: AuditedCall): string {
  if (plain !== null && plain.actions.length > 0) {
    return plain.actions.map(plainActionLine).join('; ')
  }
  return summary === '' ? tool_name : summary
}

/** Whose rule let it run. */
export const ruleOwner = (call: AuditedCall): string => (call.rule_global ? 'every agent' : 'this agent')

const DAY_MS = 24 * 60 * 60 * 1000

const dayKey = (at: Date) => at.toDateString()

function dayLabel(at: Date, now: number): string {
  if (dayKey(at) === dayKey(new Date(now))) {
    return 'Today'
  }
  if (dayKey(at) === dayKey(new Date(now - DAY_MS))) {
    return 'Yesterday'
  }
  return at.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })
}

export interface AuditedDay {
  key: string
  label: string
  calls: AuditedCall[]
}

/** The calls by the day they were made, in the order given. */
export function byDay(calls: readonly AuditedCall[], now: number): AuditedDay[] {
  const days = new Map<string, AuditedDay>()
  for (const call of calls) {
    const at = new Date(call.created_at)
    const key = dayKey(at)
    const day = days.get(key) ?? { key, label: dayLabel(at, now), calls: [] }
    day.calls.push(call)
    days.set(key, day)
  }
  return [...days.values()]
}
