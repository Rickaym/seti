import { eventsOf, isRuntimeRow, rowEvents, type WireRow, type TaskRewind, type ToolCall } from '@seti/shared'
import { isQuestionCall } from '@/lib/question-calls'
import type { TranscriptItem } from '@/lib/rewind'
import { isAgentTool } from '@/lib/subtasks'
import { rendersContent, rowCalls, rowResults, subagentOf } from '@/lib/transcript'

/** `tool` rows may fold into a group, `quiet` rows show nothing, `break` rows show on their own. */
export type RowRole = 'tool' | 'quiet' | 'break'

/** A row shown on its own, or a run of tool calls folded into one group row. */
export type Segment = { type: 'row'; row: WireRow } | { type: 'tools'; rows: readonly WireRow[]; calls: number }

/** What decides whether a row shows in a transcript, as the transcript itself decides it. */
export interface RoleContext {
  hiddenInits: ReadonlySet<number>
  /** Calls whose rows are loaded; a result without its call shows on its own. */
  calls: ReadonlySet<string>
  subagentRows: boolean
  /** Rows with a divider before them, which always starts a new group. */
  notes: ReadonlyMap<number, unknown>
}

/** Subagents and monitors keep a row of their own, so a running one is never folded away. */
const foldable = (call: ToolCall) => !isAgentTool(call) && call.shell?.action !== 'watch' && !isQuestionCall(call)

export function rowRole(row: WireRow, context: RoleContext): RowRole {
  if (context.notes.has(row.id) || !isRuntimeRow(row)) {
    return 'break'
  }
  if (!context.subagentRows && subagentOf(row) !== null) {
    return 'quiet'
  }
  const events = rowEvents(row)
  if (events.some((event) => event.type === 'session.started')) {
    return context.hiddenInits.has(row.id) ? 'quiet' : 'break'
  }
  const calls = rowCalls(row)
  if (calls.length > 0) {
    const spoken = eventsOf(events, 'message').some((event) => event.role === 'agent' && event.text.trim() !== '')
    return spoken || !calls.every(foldable) ? 'break' : 'tool'
  }
  if (rowResults(row).some((ref) => !context.calls.has(ref.callId))) {
    return 'break'
  }
  return rendersContent(row) ? 'break' : 'quiet'
}

/** Fewest calls a run needs to fold; one call stays a row, so a second one swaps in place. */
const MIN_CALLS = 2

/** Folds runs of calls with nothing shown between them; a group runs up to the next shown row. */
export function groupRows(rows: readonly WireRow[], role: (row: WireRow) => RowRole): Segment[] {
  const segments: Segment[] = []
  let run: WireRow[] = []
  let calls = 0
  const flush = () => {
    if (calls >= MIN_CALLS) {
      segments.push({ type: 'tools', rows: run, calls })
    } else {
      segments.push(...run.map((row) => ({ type: 'row' as const, row })))
    }
    run = []
    calls = 0
  }
  for (const row of rows) {
    const kind = role(row)
    if (kind === 'tool') {
      run.push(row)
      calls += rowCalls(row).length
    } else if (kind === 'quiet' && run.length > 0) {
      run.push(row)
    } else {
      flush()
      segments.push({ type: 'row', row })
    }
  }
  flush()
  return segments
}

/** A transcript entry as shown: a row or group of calls, a rewind note, or a rewound fold. */
export type TranscriptView =
  | Segment
  | { type: 'note'; rewind: TaskRewind }
  | { type: 'rewound'; rewind: TaskRewind; rows: readonly WireRow[]; count: number; segments: Segment[] }

/** Folds runs of tool calls among the transcript's rows and inside rewound folds; null folds none. */
export function transcriptViews(
  items: readonly TranscriptItem[],
  role: ((row: WireRow) => RowRole) | null,
): TranscriptView[] {
  const segment = (rows: readonly WireRow[]): Segment[] =>
    role === null ? rows.map((row) => ({ type: 'row', row })) : groupRows(rows, role)
  const views: TranscriptView[] = []
  let run: WireRow[] = []
  const flush = () => {
    views.push(...segment(run))
    run = []
  }
  for (const item of items) {
    if (item.type === 'row') {
      run.push(item.row)
      continue
    }
    flush()
    views.push(item.type === 'note' ? item : { ...item, segments: segment(item.rows) })
  }
  flush()
  return views
}
