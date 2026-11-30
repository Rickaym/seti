import fs from 'node:fs'
import { proofFile, type ProofFeature, type ProofOutcome, type ProofRow, type StoredRuntime } from '@seti/shared'
import { ProofFailure } from './api.js'

const REASON_MAX = 300
/** Strings shaped like provider keys, which no row may carry. */
const KEY_SHAPE = /\b(sk-[\w-]{8,}|AIza[\w-]{20,})/g

/** How many strings shaped like provider keys a text holds. */
export const keyShapes = (text: string): number => text.match(KEY_SHAPE)?.length ?? 0

/** A text with anything shaped like a provider key masked. */
export const cleanText = (text: string): string => text.replace(KEY_SHAPE, '[key]')

/** A reason fit for a tracked file: one line, short, with anything key-shaped masked. */
export function cleanReason(text: string): string {
  const line = text
    .replace(/\s+/g, ' ')
    .trim()
    .replace(KEY_SHAPE, '[key]')
    .replaceAll(/[\u2018\u2019]/g, "'")
    .replaceAll(/[\u201c\u201d]/g, '"')
    .replaceAll(/[^\x20-\x7e]/g, '?')
  return line.length > REASON_MAX ? `${line.slice(0, REASON_MAX - 3)}...` : line
}

/** What a feature's attempt became: a pass, a failure the run explains, a skip, or not applicable. */
export function outcomeOf(
  error: unknown,
  kindOf: (e: unknown) => 'skip' | 'na' | null,
): { outcome: ProofOutcome; reason: string } {
  if (error === null) {
    return { outcome: 'pass', reason: '' }
  }
  const message = error instanceof Error ? error.message : JSON.stringify(error)
  const kind = kindOf(error)
  if (kind !== null) {
    return { outcome: kind, reason: cleanReason(message) }
  }
  return { outcome: 'fail', reason: cleanReason(error instanceof ProofFailure ? message : `runner error: ${message}`) }
}

interface RowKey {
  runtime: StoredRuntime
  model: string
  feature: ProofFeature
}

const same = (a: RowKey, b: RowKey) => a.runtime === b.runtime && a.model === b.model && a.feature === b.feature

/** Whether a fresh row replaces the tracked one: a skip never hides a pass on the same version. */
const replaces = (fresh: ProofRow, tracked: ProofRow) =>
  !(fresh.outcome === 'skip' && tracked.outcome === 'pass' && fresh.version === tracked.version)

/** The tracked rows with `fresh` in place of the rows they replace, in a stable order. */
export function mergeRows(tracked: readonly ProofRow[], fresh: readonly ProofRow[]): ProofRow[] {
  const kept = tracked.filter((row) => !fresh.some((each) => same(each, row) && replaces(each, row)))
  const added = fresh.filter((row) => !tracked.some((each) => same(each, row) && !replaces(row, each)))
  const key = (row: ProofRow) => `${row.runtime}\u0000${row.model}\u0000${row.feature}`
  return [...kept, ...added].sort((a, b) => key(a).localeCompare(key(b)))
}

export function readRows(file: string): ProofRow[] {
  return fs.existsSync(file) ? proofFile.parse(JSON.parse(fs.readFileSync(file, 'utf8'))).rows : []
}

export function writeRows(file: string, fresh: readonly ProofRow[]): void {
  const rows = mergeRows(readRows(file), fresh)
  fs.writeFileSync(file, `${JSON.stringify({ rows }, null, 2)}\n`)
}

/** Stops the run once the agents' reported cost passes the limit. */
export class Budget {
  private spent = 0
  private halted: string | null = null
  readonly limit: number

  constructor(limit: number) {
    this.limit = limit
  }

  add(usd: number): void {
    this.spent += usd
  }

  get total(): number {
    return this.spent
  }

  /** Stops the run at once, as when the login reports its usage limit. */
  halt(reason: string): void {
    this.halted = reason
  }

  /** Why the run stops, or null while it goes on. */
  get stopped(): string | null {
    if (this.halted !== null) {
      return this.halted
    }
    return this.spent >= this.limit ? `the run reached its budget of ${String(this.limit)} USD` : null
  }
}
