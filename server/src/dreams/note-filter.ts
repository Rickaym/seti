import {
  replaceValues,
  sensitiveKinds,
  sensitiveSpans,
  withoutSensitive,
  type SensitiveKind,
  type SensitiveSpan,
} from '../sensitive.js'

/** A memory text after the filter, with how many of its lines it rewrote or dropped. */
export interface Filtered {
  text: string
  /** Lines the filter rewrote or dropped. */
  filtered: number
  /** Lines that hold something sensitive the filter left, since it is not Seti's to change. */
  kept: number
}

type Pick = (one: SensitiveSpan) => boolean

const linesOf = (text: string) => text.split('\n')

/**
 * Rewrites or drops each line `ours` says is Seti's to change, taking out only the values `fresh`
 * picks; every other line that holds a sensitive value is counted and left as it is.
 */
export function filterLines(text: string, ours: (line: string) => boolean, fresh: Pick): Filtered {
  let filtered = 0
  let kept = 0
  const out: string[] = []
  for (const line of linesOf(text)) {
    const clean = ours(line) ? withoutSensitive(line, fresh) : line
    if (clean !== line) {
      filtered += 1
    } else if (sensitiveSpans(line).length > 0) {
      kept += 1
    }
    if (clean !== null) {
      out.push(clean)
    }
  }
  return { text: out.join('\n'), filtered, kept }
}

/** A text with the values `fresh` picks named by what they were, no line dropped. */
export const scrubValues = (text: string, fresh: Pick): string =>
  linesOf(text)
    .map((line) => replaceValues(line, fresh).text)
    .join('\n')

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

/** Picks the values memory did not hold before the dream, wherever they were. */
const unknown =
  (known: ReadonlySet<string>): Pick =>
  (one) =>
    !known.has(one.key)

/**
 * The filter on what a dream added: lines `before` held stay, and so does a value memory already
 * held in any file, so a note the dream moved, merged or re-tagged keeps it.
 */
export const filterAdded = (before: string, after: string, known: ReadonlySet<string>): Filtered =>
  filterLines(after, addedJudge(before), unknown(known))

/** The kinds of the new sensitive values in the lines a change adds, for the dream's gate. */
export function addedKinds(before: string, after: string, known: ReadonlySet<string>): SensitiveKind[] {
  const added = addedJudge(before)
  return sensitiveKinds(
    linesOf(after)
      .filter((line) => added(line))
      .join('\n'),
    unknown(known),
  )
}
