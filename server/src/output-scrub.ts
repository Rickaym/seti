import type { Mark, Tally } from './scrub-session.js'
import { scrubShapes } from './scrub.js'
import type { ValueMatcher } from './value-matcher.js'

/** What replaces a hidden value in output a model reads; never `[redacted]`, which code uses. */
export const hiddenMark: Mark = (kind) => `[hidden by Seti: ${kind}]`

/** How many values of one kind were hidden; never the value. */
export interface OutputFinding {
  kind: string
  count: number
}

/** Seti's own connection placeholders, which agents need to see as they are. */
const PLACEHOLDER = /seti-secret-[a-z][a-z0-9_]{1,62}-[0-9a-f]{32}(?![0-9a-f])/g

/** Counts hidden values by kind across several texts. */
class Findings {
  private readonly counts = new Map<string, number>()

  readonly tally: Tally = (kind) => {
    this.counts.set(kind, (this.counts.get(kind) ?? 0) + 1)
  }

  list(): OutputFinding[] {
    return [...this.counts].map(([kind, count]) => ({ kind, count }))
  }
}

function scrubPiece(text: string, values: ValueMatcher, tally: Tally): string {
  return scrubShapes(values.hide(text, hiddenMark, tally), hiddenMark, tally)
}

/** One text scrubbed between placeholders, which no rule or value ever touches. */
function scrubText(text: string, values: ValueMatcher, tally: Tally): string {
  let out = ''
  let last = 0
  for (const match of text.matchAll(PLACEHOLDER)) {
    out += scrubPiece(text.slice(last, match.index), values, tally) + match[0]
    last = match.index + match[0].length
  }
  return out + scrubPiece(text.slice(last), values, tally)
}

/**
 * Output a model is about to read with credentials hidden: the exact values Seti holds first, so
 * no shape rule can leave part of one, then the shape-only rules. Placeholders stay; findings
 * carry kinds and counts, never a value.
 */
export function scrubOutput(text: string, values: ValueMatcher): { text: string; findings: OutputFinding[] } {
  const findings = new Findings()
  const scrubbed = scrubText(text, values, findings.tally)
  return { text: scrubbed, findings: findings.list() }
}

const isBinary = (value: object, key: string) =>
  (key === 'data' && 'type' in value && (value.type === 'image' || value.type === 'audio')) ||
  (key === 'blob' && 'uri' in value) ||
  (key === 'data' && 'type' in value && value.type === 'base64')

/** Every string of a JSON value through `scrub`, base64 media skipped; unchanged parts stay. */
export function mapJsonStrings(value: unknown, scrub: (text: string) => string): unknown {
  if (typeof value === 'string') {
    return scrub(value)
  }
  if (Array.isArray(value)) {
    const next = value.map((item) => mapJsonStrings(item, scrub))
    return next.some((item, index) => item !== value[index]) ? next : value
  }
  if (typeof value !== 'object' || value === null) {
    return value
  }
  const entries = Object.entries(value)
  const next = entries.map(([key, item]) => [key, isBinary(value, key) ? item : mapJsonStrings(item, scrub)] as const)
  return next.some(([, item], index) => item !== entries[index]?.[1]) ? Object.fromEntries(next) : value
}

/** A tool result, such as an MCP result, with every text in it scrubbed as `scrubOutput` does. */
export function scrubOutputJson<T>(value: T, values: ValueMatcher): { value: T; findings: OutputFinding[] } {
  const findings = new Findings()
  const scrubbed = mapJsonStrings(value, (text) => scrubText(text, values, findings.tally)) as T
  return { value: scrubbed, findings: findings.list() }
}
