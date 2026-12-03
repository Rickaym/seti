import type { SetiInput, Task } from '@seti/shared'

/** An MCP server or plugin the user turned on or off for an agent, by its access id and name. */
export interface ToolChange {
  kind: 'mcp' | 'plugin'
  id: string
  name: string
  on: boolean
}

/** What waits to reach an agent's running process: the changes, and answers that wait on them. */
export interface PendingTools {
  changes: Map<string, ToolChange>
  notes: SetiInput[]
  /** The chat line for an agent with no open process, as the switch wrote it before. */
  line: string | null
}

const pending = new Map<string, PendingTools>()
/** Changes on their way into a process, still counted until they arrived. */
const inFlight = new Map<string, PendingTools>()

const emptyEntry = (): PendingTools => ({ changes: new Map(), notes: [], line: null })

/** What waits for the agent or is on its way into its process. */
export const pendingTools = (taskId: string): PendingTools | undefined => pending.get(taskId) ?? inFlight.get(taskId)

/** Takes what waits for the agent, as one reach carries it into its process. */
export function holdPending(taskId: string): PendingTools | undefined {
  const entry = pending.get(taskId)
  pending.delete(taskId)
  if (entry !== undefined) {
    inFlight.set(taskId, entry)
  }
  return entry
}

/** The held changes arrived, or with `back` wait again, before anything that came meanwhile. */
export function releasePending(taskId: string, back = false): void {
  const held = inFlight.get(taskId)
  inFlight.delete(taskId)
  if (!back || held === undefined) {
    return
  }
  const later = pending.get(taskId)
  pending.set(taskId, held)
  if (later !== undefined) {
    addPending(taskId, [...later.changes.values()], later.line)
    held.notes.push(...later.notes)
  }
}

export function addPending(taskId: string, changes: readonly ToolChange[], line: string | null): PendingTools {
  const entry = pending.get(taskId) ?? emptyEntry()
  for (const change of changes) {
    entry.changes.set(`${change.kind}:${change.name}`, change)
  }
  entry.line = line ?? entry.line
  pending.set(taskId, entry)
  return entry
}

/** Servers turned off while the agent's process runs, until a new process leaves them out. */
export function removedServers(taskId: string): string[] {
  const entries = [pending.get(taskId), inFlight.get(taskId)]
  const changes = entries.flatMap((entry) => [...(entry?.changes.values() ?? [])])
  return changes.filter((change) => change.kind === 'mcp' && !change.on).map((change) => change.name)
}

type ChangedListener = (task: Task, changes: readonly ToolChange[], line: string) => Promise<void>
type NoteListener = (taskId: string, input: SetiInput) => Promise<boolean>

let changedListener: ChangedListener = async (_task, _changes, _line) => Promise.resolve()
let noteListener: NoteListener = async (_taskId, _input) => Promise.resolve(false)

/** Who carries changes of an agent's servers and plugins to its running process. */
export function onToolsChanged(changed: ChangedListener, note: NoteListener): void {
  changedListener = changed
  noteListener = note
}

/** The user turned servers or plugins on or off for the agent; `line` is the chat note. */
export const toolsChanged: ChangedListener = async (task, changes, line) => changedListener(task, changes, line)

/** Hands an answer to wait for the agent's new tools; false when nothing waits, so it goes now. */
export const noteAfterTools: NoteListener = async (taskId, input) => noteListener(taskId, input)
