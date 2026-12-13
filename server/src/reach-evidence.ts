import { rowEvents, type MessageRow, type ToolCall } from '@seti/shared'
import { shellFindings } from './reach-evidence-commands.js'
import { urlFinding } from './reach-evidence-network.js'
import { pathFinding, type Finding, type PathPlaces } from './reach-evidence-paths.js'
import { toolCallRows } from './store/tool-call-rows.js'

/** What the scan counted of one finding in its window: calls and the last day one used it. */
export interface Tally extends Finding {
  count: number
  last_day: string
}

/** Distinct findings kept per agent and day; a day past it counts only what it already has. */
export const MAX_DAY_FINDINGS = 300

/** Agents whose scan stays in memory between reads; the oldest goes first. */
const CACHED_AGENTS = 50

const PAGE_ROWS = 500

const keyOf = (finding: Finding) => `${finding.kind}\u0000${finding.name}`

const listed = (finding: Finding | null): Finding[] => (finding === null ? [] : [finding])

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

/**
 * One agent's findings per UTC day, folded from its tool calls in id order. It keeps kinds,
 * names, counts and days in memory only; no command line, path of a file or result is kept.
 */
export class EvidenceIndex {
  lastId = 0
  readonly places: string
  private readonly days = new Map<string, Map<string, Tally>>()

  constructor(places: string) {
    this.places = places
  }

  apply(row: MessageRow, places: PathPlaces): void {
    if (row.id <= this.lastId) {
      return
    }
    this.lastId = row.id
    const day = row.created_at.slice(0, 10)
    for (const event of rowEvents(row)) {
      if (event.type === 'tool.started') {
        this.add(day, callFindings(event.call, places))
      }
    }
  }

  /** Counts each finding of one call once, as a write where any of its uses writes. */
  private add(day: string, findings: readonly Finding[]): void {
    const tallies = this.days.get(day) ?? new Map<string, Tally>()
    this.days.set(day, tallies)
    const once = new Map<string, Finding>()
    for (const finding of findings) {
      const seen = once.get(keyOf(finding))
      once.set(keyOf(finding), seen === undefined ? finding : { ...seen, write: seen.write || finding.write })
    }
    for (const finding of once.values()) {
      const key = keyOf(finding)
      const seen = tallies.get(key)
      if (seen !== undefined) {
        seen.count += 1
        seen.write ||= finding.write
      } else if (tallies.size < MAX_DAY_FINDINGS) {
        tallies.set(key, { ...finding, count: 1, last_day: day })
      }
    }
  }

  /** The findings of the days since `sinceDay`, each once with its calls and last day. */
  since(sinceDay: string): Tally[] {
    const merged = new Map<string, Tally>()
    for (const [day, tallies] of this.days) {
      if (day < sinceDay) {
        this.days.delete(day)
        continue
      }
      for (const [key, tally] of tallies) {
        const seen = merged.get(key)
        merged.set(
          key,
          seen === undefined
            ? { ...tally }
            : {
                ...seen,
                count: seen.count + tally.count,
                write: seen.write || tally.write,
                last_day: seen.last_day > tally.last_day ? seen.last_day : tally.last_day,
              },
        )
      }
    }
    return [...merged.values()].toSorted((a, b) =>
      a.count === b.count ? a.name.localeCompare(b.name) : b.count - a.count,
    )
  }
}

const indexes = new Map<string, EvidenceIndex>()
/** Scans of one agent run one at a time, so no row is folded in twice. */
const scans = new Map<string, Promise<unknown>>()

async function foldNew(taskId: string, index: EvidenceIndex, places: PathPlaces, since: string): Promise<void> {
  for (;;) {
    const page = await toolCallRows.after(taskId, index.lastId, since, PAGE_ROWS)
    for (const row of page) {
      index.apply(row, places)
    }
    if (page.length < PAGE_ROWS) {
      return
    }
  }
}

function indexFor(taskId: string, places: PathPlaces): EvidenceIndex {
  const signature = JSON.stringify(places)
  const known = indexes.get(taskId)
  if (known?.places === signature) {
    return known
  }
  indexes.delete(taskId)
  if (indexes.size >= CACHED_AGENTS) {
    const oldest = indexes.keys().next().value
    if (oldest !== undefined) {
      indexes.delete(oldest)
    }
  }
  const fresh = new EvidenceIndex(signature)
  indexes.set(taskId, fresh)
  return fresh
}

/**
 * What the agent's tool calls since `sinceDay` used that the sandbox refuses or changes. It reads
 * only the rows that start calls, in Seti's own process, and folds in only rows new since the
 * last read; a change of the agent's folders starts the scan again.
 */
export async function agentEvidence(taskId: string, places: PathPlaces, sinceDay: string): Promise<Tally[]> {
  const index = indexFor(taskId, places)
  const run = async () => {
    await foldNew(taskId, index, places, `${sinceDay}T00:00:00.000Z`)
    return index.since(sinceDay)
  }
  const next = (scans.get(taskId) ?? Promise.resolve()).then(run, run)
  scans.set(taskId, next)
  void next.finally(() => {
    if (scans.get(taskId) === next) {
      scans.delete(taskId)
    }
  })
  return next
}
