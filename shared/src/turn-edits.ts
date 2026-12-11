import { rowEvents, toolEnds, type EventOf, type WireRow } from './event-rows.js'
import type { RuntimeEvent, ToolCall } from './events.js'
import { isRecord } from './lenient.js'
import { lineDiff } from './line-diff.js'

type EditedStatus = 'created' | 'edited' | 'deleted'

/** One file a turn's edit calls touched, with the lines they added and removed where known. */
export interface EditedFile {
  /** As the agent named it. */
  path: string
  status: EditedStatus
  /** Null when a call's line counts are not on record, such as a whole-file write over a file. */
  added: number | null
  removed: number | null
}

/** What a turn's edit and write calls changed, its subagents' included; null totals are unknown. */
export interface TurnEdits {
  files: EditedFile[]
  added: number | null
  removed: number | null
}

type Counts = Pick<EditedFile, 'added' | 'removed'>

const UNKNOWN: Counts = { added: null, removed: null }

const text = (value: unknown, key: string): string | undefined => {
  const field = isRecord(value) ? value[key] : undefined
  return typeof field === 'string' ? field : undefined
}

/** Lines in a file's text, a final newline ending the last line rather than starting another. */
function lineCount(content: string): number {
  const lines = content.split('\n').length
  return content.endsWith('\n') ? lines - 1 : lines
}

/** Added and removed lines of hunk bodies, whose lines start with `+`, `-` or a space. */
const hunkCounts = (lines: readonly string[]): Counts => ({
  added: lines.filter((each) => each.startsWith('+')).length,
  removed: lines.filter((each) => each.startsWith('-')).length,
})

/** Claude Code's own report of an edit or write: its patch, and whether it created the file. */
function fromReport(call: ToolCall, report: unknown, cut: boolean): EditedFile[] | null {
  const patch = isRecord(report) ? report.structuredPatch : undefined
  const named = call.edit?.changes[0]?.path
  const path = text(report, 'filePath') ?? named
  if (!Array.isArray(patch) || path === undefined || (named !== undefined && named !== path)) {
    return null
  }
  if (text(report, 'type') === 'create') {
    const content = text(report, 'content') ?? text(call.input, 'content')
    const added = cut || content === undefined ? null : lineCount(content)
    return [{ path, status: 'created', added, removed: 0 }]
  }
  const lines = patch.flatMap((hunk: unknown) => {
    const body = isRecord(hunk) ? hunk.lines : undefined
    return Array.isArray(body) ? body.filter((each): each is string => typeof each === 'string') : []
  })
  return [{ path, status: 'edited', ...hunkCounts(lines) }]
}

type Change = NonNullable<ToolCall['edit']>['changes'][number]

/** A runtime's patch: unified hunks, or a created or deleted file's whole text. */
function patchCounts(change: Change, diff: string): Counts {
  const lines = diff.split('\n')
  const first = lines.findIndex((each) => each.startsWith('@@'))
  if (first >= 0) {
    return hunkCounts(lines.slice(first).filter((each) => !each.startsWith('@@')))
  }
  if (change.op === 'create') {
    return { added: lineCount(diff), removed: 0 }
  }
  return change.op === 'delete' ? { added: 0, removed: lineCount(diff) } : UNKNOWN
}

function changeCounts(call: ToolCall, change: Change): Counts {
  if (change.diff !== undefined) {
    return patchCounts(change, change.diff)
  }
  const everywhere = isRecord(call.input) && call.input.replace_all === true
  if (change.before === undefined || change.after === undefined || everywhere) {
    return UNKNOWN
  }
  const lines = lineDiff(change.before, change.after)
  return {
    added: lines.filter((each) => each.kind === 'add').length,
    removed: lines.filter((each) => each.kind === 'del').length,
  }
}

const STATUS: Record<Change['op'], EditedStatus> = {
  write: 'edited',
  create: 'created',
  update: 'edited',
  delete: 'deleted',
  move: 'edited',
}

/** The files one finished edit call changed, from its runtime's report, else from what it sent. */
export function callEdits(call: ToolCall, end: EventOf<'tool.ended'>, cut: boolean): EditedFile[] {
  if (call.kind !== 'edit' || end.status !== 'ok') {
    return []
  }
  const reported = fromReport(call, end.result.structured, cut)
  if (reported !== null) {
    return reported
  }
  return (call.edit?.changes ?? []).flatMap((change) => {
    const path = change.op === 'move' ? (change.to ?? change.path) : change.path
    const counts = cut ? UNKNOWN : changeCounts(call, change)
    return path === '' ? [] : [{ path, status: STATUS[change.op], ...counts }]
  })
}

const plus = (a: number | null, b: number | null) => (a === null || b === null ? null : a + b)

function statusAfter(before: EditedStatus, next: EditedStatus): EditedStatus {
  if (next === 'deleted') {
    return 'deleted'
  }
  if (before === 'deleted') {
    return 'edited'
  }
  return before === 'created' ? 'created' : next
}

/** Folds one call's changes into the turn's files, a file's counts summed over its edits. */
function addEdits(files: Map<string, EditedFile>, edits: readonly EditedFile[]): void {
  for (const edit of edits) {
    const known = files.get(edit.path)
    files.set(
      edit.path,
      known === undefined
        ? { ...edit }
        : {
            path: edit.path,
            status: statusAfter(known.status, edit.status),
            added: plus(known.added, edit.added),
            removed: plus(known.removed, edit.removed),
          },
    )
  }
}

function summary(files: ReadonlyMap<string, EditedFile>): TurnEdits {
  const list = [...files.values()]
  return {
    files: list,
    added: list.reduce<number | null>((sum, file) => plus(sum, file.added), 0),
    removed: list.reduce<number | null>((sum, file) => plus(sum, file.removed), 0),
  }
}

/** A turn the runtime ran for a background notice without a step, as a resumed session does. */
export const quietTurn = (end: EventOf<'turn.ended'>) =>
  end.cause === 'background' && end.steps === 0 && end.status !== 'error'

interface Seen {
  ends: ReadonlyMap<string, EventOf<'tool.ended'>>
  /** Calls whose input or result this copy of the rows cuts. */
  cut: ReadonlySet<string>
}

/** Folds one event into the open turn's files; true when the event ends that turn. */
function foldEvent(files: Map<string, EditedFile>, event: RuntimeEvent, seen: Seen): boolean {
  if (event.type !== 'tool.started') {
    return event.type === 'turn.ended' && !quietTurn(event)
  }
  const end = seen.ends.get(event.call.callId)
  if (end !== undefined) {
    addEdits(files, callEdits(event.call, end, seen.cut.has(event.call.callId)))
  }
  return false
}

/**
 * What each turn edited, by the row that ends it, from the edit calls that finished since the
 * turn before ended. With `complete` false the rows may start inside a turn, so the first turn
 * they end gets nothing rather than a part unless a prompt starts it before any edit. Changes
 * made by commands are not edit calls.
 */
export function turnEdits(rows: readonly WireRow[], complete: boolean): Map<number, TurnEdits> {
  const seen: Seen = { ends: toolEnds(rows), cut: new Set(rows.flatMap((row) => row.trimmed ?? [])) }
  const turns = new Map<number, TurnEdits>()
  const files = new Map<string, EditedFile>()
  let whole = complete
  for (const row of rows) {
    whole ||= row.kind === 'prompt' && files.size === 0
    for (const event of rowEvents(row)) {
      if (foldEvent(files, event, seen)) {
        if (whole && files.size > 0) {
          turns.set(row.id, summary(files))
        }
        files.clear()
        whole = true
      }
    }
  }
  return turns
}

/** "Edited 3 files", the words a turn's edit summary starts with. */
export const editedFiles = (count: number) => `Edited ${String(count)} ${count === 1 ? 'file' : 'files'}`

/** "+12 -3", or nothing when a count is unknown. */
export const lineCounts = ({ added, removed }: Counts) =>
  added === null || removed === null ? '' : `+${String(added)} -${String(removed)}`
