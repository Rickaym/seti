import { sensitiveKinds, withoutSensitive, type SensitiveKind } from '../sensitive.js'

/** A memory text after the filter, with how many of its lines it rewrote or dropped. */
export interface Filtered {
  text: string
  /** Lines the filter rewrote or dropped. */
  filtered: number
  /** Lines that hold something sensitive but are not the filter's to change. */
  kept: number
}

const linesOf = (text: string) => text.split('\n')

/**
 * Rewrites or drops each line `ours` says is Seti's to change and that holds a contact, a secret
 * or a credential path; every other such line is counted and left as it is.
 */
export function filterLines(text: string, ours: (line: string) => boolean): Filtered {
  let filtered = 0
  let kept = 0
  const out: string[] = []
  for (const line of linesOf(text)) {
    const clean = withoutSensitive(line)
    if (clean === line) {
      out.push(line)
    } else if (!ours(line)) {
      kept += 1
      out.push(line)
    } else {
      filtered += 1
      if (clean !== null) {
        out.push(clean)
      }
    }
  }
  return { text: out.join('\n'), filtered, kept }
}

/** Judges each line of `after` once: true for the lines `before` does not hold, as a multiset. */
function addedJudge(before: string): (line: string) => boolean {
  const left = new Map<string, number>()
  for (const line of linesOf(before)) {
    left.set(line, (left.get(line) ?? 0) + 1)
  }
  return (line) => {
    const n = left.get(line) ?? 0
    left.set(line, n - 1)
    return n <= 0
  }
}

/** The filter on what a change added: lines `before` held stay as they were. */
export const filterAdded = (before: string, after: string): Filtered => filterLines(after, addedJudge(before))

/** The kinds of sensitive text in the lines a change adds, for the dream's gate. */
export function addedKinds(before: string, after: string): SensitiveKind[] {
  const added = addedJudge(before)
  return sensitiveKinds(
    linesOf(after)
      .filter((line) => added(line))
      .join('\n'),
  )
}
