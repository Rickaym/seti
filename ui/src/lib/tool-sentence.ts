import { lineDiff, type ToolCall } from '@seti/shared'
import { commandLine, toolKind, toolName, toolSummary, type ToolKind } from '@/lib/tool-summary'
import { inputString } from '@/lib/transcript'

/** What a call does as a sentence, and the quiet detail after it. */
export interface ToolSentence {
  text: string
  detail: string
  /** The text is the agent's own sentence for a shell call, not words built from the command. */
  purpose: boolean
}

/** What a shell call says it is for, on one line; undefined when the call gave no sentence. */
export function shellPurpose(call: ToolCall): string | undefined {
  const line = (call.shell?.description ?? inputString(call.input, 'description'))?.replace(/\s+/gu, ' ').trim()
  return line === '' ? undefined : line
}

/** Lines an edit adds and removes, from its old and new text or its patches. */
export function editStat(call: ToolCall): { added: number; removed: number } | null {
  const before = inputString(call.input, 'old_string')
  const after = inputString(call.input, 'new_string') ?? inputString(call.input, 'content')
  if (after !== undefined) {
    const lines = lineDiff(before ?? '', after)
    const added = lines.filter((line) => line.kind === 'add').length
    const removed = before === undefined ? 0 : lines.filter((line) => line.kind === 'del').length
    return { added, removed }
  }
  const patches = (call.edit?.changes ?? []).flatMap((change) => (change.diff ?? '').split('\n'))
  if (patches.length === 0) {
    return null
  }
  return {
    added: patches.filter((line) => line.startsWith('+') && !line.startsWith('+++')).length,
    removed: patches.filter((line) => line.startsWith('-') && !line.startsWith('---')).length,
  }
}

const statText = (call: ToolCall) => {
  const stat = editStat(call)
  return stat === null ? '' : `+${String(stat.added)} -${String(stat.removed)}`
}

type Verb = (summary: string, live: boolean) => string

const VERBS: Record<ToolKind, Verb> = {
  command: (summary, live) => `${live ? 'Running' : 'Ran'} ${summary}`,
  monitor: (summary, live) => `${live ? 'Watching' : 'Watched'} ${summary}`,
  read: (summary, live) => `${live ? 'Reading' : 'Read'} ${summary}`,
  edit: (summary, live) => `${live ? 'Editing' : 'Edited'} ${summary}`,
  search: (summary, live) => `${live ? 'Searching for' : 'Searched for'} ${summary}`,
  web: (summary, live) => `${live ? 'Fetching' : 'Fetched'} ${summary}`,
  agent: (summary) => summary,
  todo: (_, live) => (live ? 'Updating the plan' : 'Updated the plan'),
  mcp: (summary) => summary,
  other: (summary) => summary,
}

/** The last two parts of a path, which say which file without the folders above it. */
const shortPath = (path: string) => path.split('/').filter(Boolean).slice(-3).join('/')

const isShell = (kind: ToolKind) => kind === 'command' || kind === 'monitor'

function detailOf(call: ToolCall, kind: ToolKind, summary: string): string {
  if (kind === 'edit') {
    return statText(call)
  }
  return kind === 'todo' || kind === 'mcp' || kind === 'other' ? summary : ''
}

/** What the sentence names: the file for reads and edits, the command itself for the shell. */
function subjectOf(call: ToolCall, kind: ToolKind, summary: string): string {
  if (kind === 'read' || kind === 'edit') {
    return shortPath(summary)
  }
  return isShell(kind) ? (commandLine(call) ?? summary) : summary
}

/** A tool line's words: a shell call's own sentence, else "Ran pnpm test" or "Edited src/app.ts". */
export function toolSentence(call: ToolCall, live: boolean): ToolSentence {
  const kind = toolKind(call)
  const purpose = isShell(kind) ? shellPurpose(call) : undefined
  if (purpose !== undefined) {
    return { text: purpose, detail: '', purpose: true }
  }
  const summary = toolSummary(call)
  const subject = subjectOf(call, kind, summary)
  const name = toolName(call.name).name
  const text = kind === 'mcp' || kind === 'other' ? name : VERBS[kind](subject, live)
  return { text, detail: detailOf(call, kind, summary), purpose: false }
}

/** What a running call does in plain words, for the line that stands in for its group. */
export function liveSentence(call: ToolCall): string {
  const kind = toolKind(call)
  if (kind !== 'mcp' && kind !== 'other') {
    return toolSentence(call, true).text
  }
  const { name, server } = toolName(call.name)
  const words = (server === null ? name : `${server} ${name}`).replace(/_+/gu, ' ')
  return kind === 'mcp' ? `Calling ${words}` : `Using ${words}`
}
