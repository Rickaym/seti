import { secretName } from './runbook-blanks.js'
import type { Use } from './runbook-rank.js'

const USES = 'seti.runbook.uses'
const VALUES = 'seti.runbook.values'

function read<T extends object>(key: string): Partial<T> {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(key) ?? '{}')
    return typeof parsed === 'object' && parsed !== null ? parsed : {}
  } catch {
    return {}
  }
}

function write(key: string, value: object): void {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // A full or blocked store only loses the ordering and remembered blanks.
  }
}

type Uses = Record<string, Use>
type Values = Record<string, Record<string, string>>

/** How often and when this device pasted each entry. */
export const deviceUses = (): Partial<Uses> => read<Uses>(USES)

/** Counts one paste of the entry on this device. */
export function notePaste(id: string, now = Date.now()): void {
  const uses = deviceUses()
  write(USES, { ...uses, [id]: { count: (uses[id]?.count ?? 0) + 1, at: now } })
}

/** The blanks this device last filled in for the entry. */
export const lastValues = (id: string): Record<string, string> => read<Values>(VALUES)[id] ?? {}

/** Remembers the entry's blanks on this device, except those whose name says they hold a secret. */
export function keepValues(id: string, values: Readonly<Record<string, string>>): void {
  const kept = Object.fromEntries(Object.entries(values).filter(([name]) => !secretName(name)))
  write(VALUES, { ...read<Values>(VALUES), [id]: kept })
}

/** Forgets what this device kept for an entry that was deleted. */
export function forgetEntry(id: string): void {
  const without = (record: object) => Object.fromEntries(Object.entries(record).filter(([key]) => key !== id))
  write(USES, without(deviceUses()))
  write(VALUES, without(read<Values>(VALUES)))
}
