import type {
  DreamCloneLine,
  DreamLogNight,
  DreamLogRun,
  DreamUndoItem,
  NoteCleanupResult,
  NoteCleanupRow,
} from '@seti/mod-api'

const UNITS = ['B', 'KB', 'MB', 'GB', 'TB'] as const

/** A byte count in the largest unit that keeps it at one or more, to one decimal. */
export function bytesText(bytes: number): string {
  let value = Math.abs(bytes)
  let unit = 0
  while (value >= 1024 && unit < UNITS.length - 1) {
    value /= 1024
    unit += 1
  }
  const shown = unit === 0 ? String(Math.round(value)) : value.toFixed(1).replace(/\.0$/, '')
  return `${bytes < 0 ? '-' : ''}${shown} ${UNITS[unit] ?? 'B'}`
}

/** A change with its sign, so a shrink reads as one: "-38 KB", "+2 KB", "0 B". */
export const signedBytes = (bytes: number): string => (bytes > 0 ? `+${bytesText(bytes)}` : bytesText(bytes))

export const signed = (count: number): string => (count > 0 ? `+${String(count)}` : String(count))

export const dollars = (usd: number): string => `$${usd.toFixed(2)}`

const plural = (count: number, word: string) => `${String(count)} ${word}${count === 1 ? '' : 's'}`

/** About how many tokens a text of these bytes costs, at four bytes a token. */
export const tokens = (bytes: number): number => Math.round(bytes / 4)

const secondsText = (seconds: number) =>
  seconds < 90 ? `${String(Math.round(seconds))} s` : `${String(Math.round(seconds / 60))} min`

/** How long a dream took, in seconds or minutes; empty while it runs or when it never started. */
function durationText(run: Pick<DreamLogRun, 'started_at' | 'ended_at' | 'state'>): string {
  if (run.ended_at === null || run.state === 'skipped') {
    return ''
  }
  const seconds = Math.max(0, Math.round((Date.parse(run.ended_at) - Date.parse(run.started_at)) / 1000))
  return secondsText(seconds)
}

const freedOf = (freed: DreamLogRun['freed']) => freed.rebuildable + freed.clone + freed.trash

/** A night in a line: who dreamt, who was skipped, how long, the cost and what was freed. */
export function nightLine(night: DreamLogNight): string {
  const dreamt = night.runs.filter((run) => run.state !== 'skipped').length
  const skipped = night.runs.length - dreamt + Object.values(night.skipped).reduce((sum, count) => sum + count, 0)
  const seconds = night.runs.reduce(
    (sum, run) =>
      run.ended_at === null || run.state === 'skipped'
        ? sum
        : sum + (Date.parse(run.ended_at) - Date.parse(run.started_at)) / 1000,
    0,
  )
  const parts = [
    `${String(dreamt)} dreamt`,
    ...(skipped > 0 ? [`${String(skipped)} skipped`] : []),
    ...(seconds > 0 ? [secondsText(seconds)] : []),
    dollars(night.cost_usd),
    ...(freedOf(night.freed) > 0 ? [`freed ${bytesText(freedOf(night.freed))}`] : []),
  ]
  return parts.join(', ')
}

/** One dream in a line: its outcome, duration, cost, what it freed and how memory changed. */
export function runLine(run: DreamLogRun): string {
  if (run.state === 'skipped') {
    return `skipped: ${run.reason ?? 'no reason recorded'}`
  }
  const memory =
    run.memory_before === null || run.memory_after === null
      ? []
      : [`memory ${bytesText(run.memory_before.bytes)} to ${bytesText(run.memory_after.bytes)}`]
  const parts = [
    run.reason === null ? run.state : `${run.state}: ${run.reason}`,
    ...[durationText(run)].filter((text) => text !== ''),
    dollars(run.cost_usd),
    ...(freedOf(run.freed) > 0 ? [`freed ${bytesText(freedOf(run.freed))}`] : []),
    ...memory,
    ...(run.refused > 0 ? [`${String(run.refused)} kept`] : []),
    ...(run.filtered > 0 ? [`${plural(run.filtered, 'sensitive line')} kept out of memory`] : []),
  ]
  return parts.join(', ')
}

/** What Clean notes will do, said before it runs. */
export const pendingText = (agents: number): string =>
  `Dreams wrote into the memory of ${plural(agents, 'agent')} before Seti kept contacts and secrets out. Clean notes takes the phone numbers, email addresses, secrets and credential paths dreams added out of those notes and their history; what the agent or you wrote stays. Undo puts back a removed line with each value named, not the value.`

/** What one agent's clean-up did. */
export const cleanupLine = (row: NoteCleanupRow): string =>
  [
    `removed ${plural(row.cleaned, 'sensitive line')} dreams wrote`,
    ...(row.own > 0 ? [`left ${plural(row.own, 'line')} the agent or you wrote`] : []),
  ].join(', ')

/** What one press of Clean notes did. */
export function cleanedText(result: NoteCleanupResult): string {
  const wait = result.left === 1 ? 'waits' : 'wait'
  const left = result.left > 0 ? ` ${plural(result.left, 'agent')} at work ${wait} for the next Clean notes.` : ''
  return `Checked ${plural(result.agents, 'agent')}: removed ${plural(result.cleaned, 'sensitive line')}.${left}`
}

/** Why finished clones stayed: the one reason alone, or each with its count. */
function keptText(kept: Record<string, number>): string {
  const reasons = Object.entries(kept).filter(([, count]) => count > 0)
  const total = reasons.reduce((sum, [, count]) => sum + count, 0)
  const [only] = reasons
  const why =
    reasons.length === 1 && only !== undefined
      ? only[0]
      : reasons.map(([reason, count]) => `${String(count)} ${reason}`).join(', ')
  return `kept ${String(total)}: ${why}`
}

/** Whose folders a line of the clone sweep is about. */
export const cloneOwner = (line: DreamCloneLine): string => line.title ?? 'Folders no agent owns'

/** One night's sweep of one agent's folders in a line: its clones, /tmp and caches. */
export function cloneLine(line: DreamCloneLine): string {
  const parts = [
    ...(line.removed > 0
      ? [
          `removed ${plural(line.removed, 'finished clone')}, ${bytesText(line.removed_bytes)}, not trashed since their work is on the remote`,
        ]
      : []),
    ...(line.slimmed > 0 ? [`slimmed ${String(line.slimmed)}, ${bytesText(line.slimmed_bytes)}`] : []),
    ...(line.tmp > 0 ? [`cleared ${plural(line.tmp, 'item')} from /tmp, ${bytesText(line.tmp_bytes)}`] : []),
    ...(line.caches > 0 ? [`pruned ${plural(line.caches, 'cache')}, ${bytesText(line.cache_bytes)}`] : []),
    ...(Object.keys(line.kept).length > 0 ? [keptText(line.kept)] : []),
  ]
  return parts.join('; ')
}

/** The Undo button's words for one change, as a screen reader and a tooltip say them. */
export function undoLabel(item: DreamUndoItem): string {
  if (item.kind === 'trash') {
    return `Restore ${item.label}`
  }
  return item.kind === 'subscription' ? `Undo unsubscribe from ${item.label}` : `Undo ${item.label}`
}

/** What an Undo that no longer applies says instead. */
export const undoDone = (item: DreamUndoItem): string => {
  if (item.state === 'done') {
    return item.kind === 'trash' ? 'Restored' : 'Undone'
  }
  return item.kind === 'trash' ? 'Purged' : 'Changed since'
}
