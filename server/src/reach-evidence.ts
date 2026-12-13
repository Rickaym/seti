import { projectRuntime, type ToolCall } from '@seti/shared'
import { oneLineName } from './policy/plain-message.js'
import { shellFindings } from './reach-evidence-commands.js'
import { urlFinding } from './reach-evidence-network.js'
import { pathFinding, type Finding, type PathPlaces } from './reach-evidence-paths.js'
import { credentialFindings } from './scrub.js'
import type { ToolCallRow } from './store/tool-call-rows.js'

/** What the scan counted of one finding in its window: calls and the last day one used it. */
export interface Tally extends Finding {
  count: number
  last_day: string
}

/** Distinct findings kept per agent and day; a day past it counts only what it already has. */
export const MAX_DAY_FINDINGS = 300

/** The most characters of names one agent's scan keeps in memory, across its days. */
const MAX_INDEX_CHARS = 256 * 1024

/** The longest name a finding keeps; a longer one is cut. */
export const NAME_CHARS = 200

const keyOf = (finding: Finding) => `${finding.kind}\u0000${finding.name}`

const listed = (finding: Finding | null): Finding[] => (finding === null ? [] : [finding])

/**
 * A name an agent's command gave, as the list may show it: one line, no control, bidi or
 * zero-width characters, at most 200 characters; null for one that is empty or reads as a key.
 */
export function shownName(name: string): string | null {
  const line = oneLineName(name, NAME_CHARS)
  return line.trim() === '' || credentialFindings(name).length > 0 ? null : line
}

/** The paths a call's file tools name, each with whether the call writes there. */
function filePaths(call: ToolCall): { given: string; write: boolean; file: boolean }[] {
  const reads = (call.read?.paths ?? []).map((given) => ({ given, write: false, file: true }))
  const edits = (call.edit?.changes ?? []).flatMap((change) =>
    [change.path, ...(change.to === undefined ? [] : [change.to])].map((given) => ({ given, write: true, file: true })),
  )
  const searched = call.search?.tools === true ? undefined : call.search?.path
  return [...reads, ...edits, ...(searched === undefined ? [] : [{ given: searched, write: false, file: false }])]
}

/** What one tool call uses that the sandbox refuses or changes: its command, paths and address. */
export function callFindings(call: ToolCall, places: PathPlaces): Finding[] {
  const command = call.shell?.action === 'run' ? call.shell.command : undefined
  const url = call.web?.url
  return [
    ...(command === undefined ? [] : shellFindings(command, places)),
    ...filePaths(call).flatMap(({ given, ...use }) => listed(pathFinding(given, places, use))),
    ...(url === undefined ? [] : listed(urlFinding(url))),
  ]
}

/** The calls a row starts, as Claude Code's message cut to them projects them. */
function rowCalls(row: ToolCallRow): ToolCall[] {
  try {
    return projectRuntime('claude', JSON.parse(row.calls)).flatMap((event) =>
      event.type === 'tool.started' ? [event.call] : [],
    )
  } catch {
    return []
  }
}

/** Each finding of one call once, cleaned, as a write where any of its uses writes. */
function callOnce(findings: readonly Finding[]): Map<string, Finding> {
  const once = new Map<string, Finding>()
  for (const found of findings) {
    const name = shownName(found.name)
    const finding = name === null ? null : { ...found, name }
    if (finding !== null) {
      const seen = once.get(keyOf(finding))
      once.set(keyOf(finding), seen === undefined ? finding : { ...seen, write: seen.write || finding.write })
    }
  }
  return once
}

/**
 * One agent's findings per UTC day, folded from its tool calls in id order. It keeps kinds,
 * cleaned names, counts and days in memory only, bounded per day and in characters; no command
 * line, file path or result is kept.
 */
export class EvidenceIndex {
  lastId = 0
  readonly places: string
  /** Every row up to the last fold is folded in. */
  private read = false
  private chars = 0
  private readonly days = new Map<string, Map<string, Tally>>()

  constructor(places: string) {
    this.places = places
  }

  /** Whether the last fold read every row of the window. */
  isRead(): boolean {
    return this.read
  }

  markRead(read: boolean): void {
    this.read = read
  }

  apply(row: ToolCallRow, places: PathPlaces): void {
    if (row.id <= this.lastId) {
      return
    }
    this.lastId = row.id
    const day = row.created_at.slice(0, 10)
    for (const call of rowCalls(row)) {
      this.add(day, callOnce(callFindings(call, places)))
    }
  }

  private add(day: string, once: ReadonlyMap<string, Finding>): void {
    const tallies = this.days.get(day) ?? new Map<string, Tally>()
    this.days.set(day, tallies)
    for (const [key, finding] of once) {
      const seen = tallies.get(key)
      if (seen !== undefined) {
        seen.count += 1
        seen.write ||= finding.write
      } else if (tallies.size < MAX_DAY_FINDINGS && this.chars + finding.name.length <= MAX_INDEX_CHARS) {
        tallies.set(key, { ...finding, count: 1, last_day: day })
        this.chars += finding.name.length
      }
    }
  }

  /** The findings of the days since `sinceDay`, each once with its calls and last day. */
  since(sinceDay: string): Tally[] {
    const merged = new Map<string, Tally>()
    for (const [day, tallies] of this.days) {
      if (day < sinceDay) {
        this.days.delete(day)
        this.chars -= [...tallies.values()].reduce((sum, tally) => sum + tally.name.length, 0)
        continue
      }
      for (const [key, tally] of tallies) {
        const seen = merged.get(key)
        merged.set(key, seen === undefined ? { ...tally } : joined(seen, tally))
      }
    }
    return [...merged.values()].toSorted((a, b) =>
      a.count === b.count ? a.name.localeCompare(b.name) : b.count - a.count,
    )
  }
}

const joined = (a: Tally, b: Tally): Tally => ({
  ...a,
  count: a.count + b.count,
  write: a.write || b.write,
  last_day: a.last_day > b.last_day ? a.last_day : b.last_day,
})
