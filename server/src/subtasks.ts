import {
  type JobUsage,
  type MessageRow,
  type RuntimeEvent,
  type Subtask,
  type SubtaskBrief,
  type SubtaskProgress,
  type SubtaskStatus,
  type SubtaskUsage,
  type ToolCall,
  rowEvents,
  type EventOf,
} from '@seti/shared'
import { trimText } from './wire-text.js'

type JobEvent = EventOf<'job.started'> | EventOf<'job.progress'> | EventOf<'job.updated'> | EventOf<'job.ended'>

const SUMMARY_CHARS = 200

type Ended = Exclude<SubtaskStatus, 'running' | 'unknown'>

interface Draft {
  tool_use_id: string
  tool_use_ids: string[]
  parent_tool_use_id: string | null
  message_id: number
  sdk_task_id: string | null
  description: string
  subagent_type: string | null
  background: boolean
  ended: Ended | null
  /** The runtime reported on it while Seti ran it, so a query closed without an outcome ended it. */
  live: boolean
  /** Id of the message that last started or resumed it. */
  since: number
  progress: SubtaskProgress | null
  usage: SubtaskUsage | null
  started_at: string
  ended_at: string | null
  /** The first line of its final report, and the id of the message that holds the report. */
  summary: string | null
  result_id: number | null
}

/** What a subtask index keeps, as plain data that a restart can read back. */
export interface SavedSubtasks {
  lastId: number
  drafts: Draft[]
  /** Each name a subagent is addressed by, with the subagent's place in `drafts`. */
  names: [string, number][]
}

type Patch = Partial<Draft>

const usageOf = (usage: JobUsage): SubtaskUsage => ({
  total_tokens: usage.tokens,
  tool_uses: usage.toolUses,
  duration_ms: usage.durationMs,
})

const resumed = (row: MessageRow): Patch => ({ ended: null, ended_at: null, since: row.id })

function newDraft(
  row: MessageRow,
  call: ToolCall,
  subagent: NonNullable<ToolCall['subagent']>,
  parent: string | null,
): Draft {
  return {
    tool_use_id: call.callId,
    tool_use_ids: [],
    parent_tool_use_id: parent,
    message_id: row.id,
    sdk_task_id: null,
    description: subagent.label,
    subagent_type: subagent.agentType ?? null,
    background: subagent.background === true,
    ended: null,
    live: false,
    since: row.id,
    progress: null,
    usage: null,
    started_at: row.created_at,
    ended_at: null,
    summary: null,
    result_id: null,
  }
}

/** A new final report: what the list shows of it, and where the whole text is. */
const report = (row: MessageRow, text: string): Patch => ({ summary: firstLine(text), result_id: row.id })

const endText = ({ status, result }: EventOf<'tool.ended'>): string => {
  const body = result.agent?.text ?? result.text
  return status === 'error' ? body : (result.agent?.report ?? body)
}

/** What the subagent call's own result says: launched in the background, failed, or finished. */
function agentResultPatch(draft: Draft, row: MessageRow, event: EventOf<'tool.ended'>): Patch {
  const { result } = event
  if (result.job !== undefined) {
    return { background: true }
  }
  if (event.status === 'error') {
    return { ...report(row, endText(event)), ended: 'failed', ended_at: row.created_at }
  }
  if (result.agent?.done !== true && draft.background) {
    return {}
  }
  const usage = result.agent?.usage === undefined ? draft.usage : usageOf(result.agent.usage)
  return { ...report(row, endText(event)), usage, ended: 'completed', ended_at: row.created_at }
}

const startedPatch = (draft: Draft, row: MessageRow, event: EventOf<'job.started'>): Patch => ({
  ...resumed(row),
  background: event.background ?? draft.background,
  subagent_type: draft.subagent_type ?? event.agentType ?? null,
})

const progressPatch = (event: EventOf<'job.progress'>): Patch => ({
  progress: { description: event.label, last_tool: event.lastTool ?? null, summary: event.summary ?? null },
  usage: usageOf(event.usage),
})

const ENDED_BY_PATCH: Partial<Record<string, Ended>> = { completed: 'completed', failed: 'failed', killed: 'stopped' }

function updatedPatch(draft: Draft, row: MessageRow, event: EventOf<'job.updated'>): Patch {
  const background = event.background ?? draft.background
  const ended = ENDED_BY_PATCH[event.status ?? '']
  if (ended === undefined || draft.ended !== null) {
    return { background }
  }
  const failure = draft.result_id === null && event.error !== undefined ? report(row, event.error) : {}
  return { background, ended, ended_at: event.endedAt ?? row.created_at, ...failure }
}

const endedPatch = (draft: Draft, row: MessageRow, event: EventOf<'job.ended'>): Patch => ({
  ended: event.status,
  ended_at: row.created_at,
  ...(event.summary.trim() === '' ? {} : report(row, event.summary)),
  usage: event.usage === undefined ? draft.usage : usageOf(event.usage),
})

function jobPatch(draft: Draft, row: MessageRow, event: JobEvent): Patch {
  switch (event.type) {
    case 'job.started':
      return startedPatch(draft, row, event)
    case 'job.progress':
      return progressPatch(event)
    case 'job.updated':
      return updatedPatch(draft, row, event)
    case 'job.ended':
      return endedPatch(draft, row, event)
  }
}

const isJob = (event: RuntimeEvent): event is JobEvent =>
  event.type === 'job.started' ||
  event.type === 'job.progress' ||
  event.type === 'job.updated' ||
  event.type === 'job.ended'

const callOf = (event: JobEvent): string | null => (event.type === 'job.updated' ? null : event.callId)

function firstLine(value: string): string | null {
  const line = value
    .split('\n')
    .map((part) => part.replace(/[#*`>]/g, '').trim())
    .find((part) => part !== '')
  if (line === undefined) {
    return null
  }
  return line.length > SUMMARY_CHARS ? `${line.slice(0, SUMMARY_CHARS - 3).trimEnd()}...` : line
}

/** A subagent without an outcome runs if the open query started it; otherwise it ended unseen. */
function statusOf(draft: Draft, openSince: number | null): SubtaskStatus {
  if (draft.ended !== null) {
    return draft.ended
  }
  if (openSince !== null && draft.since >= openSince) {
    return 'running'
  }
  return draft.live ? 'stopped' : 'unknown'
}

function briefOf(draft: Draft, openSince: number | null): SubtaskBrief {
  return {
    tool_use_id: draft.tool_use_id,
    tool_use_ids: [...draft.tool_use_ids],
    parent_tool_use_id: draft.parent_tool_use_id,
    message_id: draft.message_id,
    sdk_task_id: draft.sdk_task_id,
    description: draft.description,
    subagent_type: draft.subagent_type,
    background: draft.background,
    status: statusOf(draft, openSince),
    progress: draft.progress,
    usage: draft.usage,
    started_at: draft.started_at,
    ended_at: draft.ended_at,
    summary: draft.summary,
    pr_urls: [],
  }
}

/**
 * The subtasks of one task, folded from its messages in id order. Each subagent call is one; job
 * events and tool results about other calls, such as background shell commands, are ignored.
 */
export class SubtaskIndex {
  lastId = 0
  private readonly drafts: Draft[] = []
  /** Agent calls and the SendMessage calls that resumed them, by tool use id. */
  private readonly byCall = new Map<string, Draft>()
  /** Subagents by the SDK task id, agent id or name that SendMessage addresses them with. */
  private readonly byAgent = new Map<string, Draft>()

  static from({ lastId, drafts, names }: SavedSubtasks): SubtaskIndex {
    const index = new SubtaskIndex()
    index.lastId = lastId
    for (const draft of drafts) {
      index.drafts.push(draft)
      draft.tool_use_ids.forEach((id) => index.byCall.set(id, draft))
    }
    for (const [name, at] of names) {
      const draft = drafts[at]
      if (draft !== undefined) {
        index.byAgent.set(name, draft)
      }
    }
    return index
  }

  save(): SavedSubtasks {
    const places = new Map(this.drafts.map((draft, at) => [draft, at]))
    return {
      lastId: this.lastId,
      drafts: this.drafts,
      names: [...this.byAgent].map(([name, draft]) => [name, places.get(draft) ?? -1]),
    }
  }

  /** Folds one message in; true when it changed a subtask. Older messages are ignored. */
  apply(row: MessageRow): boolean {
    if (row.id <= this.lastId) {
      return false
    }
    this.lastId = row.id
    let changed = false
    for (const event of rowEvents(row)) {
      changed = this.applyEvent(row, event) || changed
    }
    return changed
  }

  /**
   * The subtasks in the order they started. `openSince` is the first message of the task's open
   * query, or null when none is open: only that query can still be running a subagent.
   */
  briefs(openSince: number | null): SubtaskBrief[] {
    return this.drafts.map((draft) => briefOf(draft, openSince))
  }

  /** One subtask, found by any of its tool use ids. */
  find(toolUseId: string, openSince: number | null): SubtaskBrief | null {
    const draft = this.byCall.get(toolUseId)
    return draft === undefined ? null : briefOf(draft, openSince)
  }

  /** The ids of the messages that hold a subtask's prompt and, once it reported, its report. */
  sources(toolUseId: string): number[] {
    const draft = this.byCall.get(toolUseId)
    return draft === undefined ? [] : [draft.message_id, ...(draft.result_id === null ? [] : [draft.result_id])]
  }

  /** A subtask's prompt and final report, read from the messages `sources` names. */
  texts(toolUseId: string, rows: readonly MessageRow[]): Pick<Subtask, 'prompt' | 'result'> {
    const draft = this.byCall.get(toolUseId)
    let prompt = ''
    let result: string | null = null
    for (const row of rows) {
      for (const event of rowEvents(row)) {
        if (event.type === 'tool.started' && event.call.callId === draft?.tool_use_id) {
          prompt = event.call.subagent?.prompt ?? ''
        } else if (row.id === draft?.result_id && (result === null || event.type !== 'job.updated')) {
          result = this.reportIn(draft, event) ?? result
        }
      }
    }
    return { prompt: trimText(prompt), result: result === null ? null : trimText(result) }
  }

  /** The final report an event of the message that set it carries, if it does. */
  private reportIn(draft: Draft, event: RuntimeEvent): string | undefined {
    if (event.type === 'tool.ended') {
      return event.callId === draft.tool_use_id && event.result.job === undefined ? endText(event) : undefined
    }
    if ((event.type !== 'job.ended' && event.type !== 'job.updated') || this.byAgent.get(event.jobId) !== draft) {
      return undefined
    }
    if (event.type === 'job.updated') {
      return event.error
    }
    return event.summary.trim() === '' ? undefined : event.summary
  }

  private alias(draft: Draft, toolUseId: string): void {
    if (!this.byCall.has(toolUseId)) {
      this.byCall.set(toolUseId, draft)
      draft.tool_use_ids.push(toolUseId)
    }
  }

  private applyEvent(row: MessageRow, event: RuntimeEvent): boolean {
    if (event.type === 'tool.started') {
      return this.applyCall(row, event)
    }
    if (event.type === 'tool.ended') {
      return this.applyEnd(row, event)
    }
    return isJob(event) && this.applyJob(row, event)
  }

  private start(row: MessageRow, call: ToolCall, subagent: NonNullable<ToolCall['subagent']>, thread: string): boolean {
    if (this.byCall.has(call.callId)) {
      return false
    }
    const parent = thread === '' ? null : (this.byCall.get(thread)?.tool_use_id ?? thread)
    const draft = newDraft(row, call, subagent, parent)
    this.alias(draft, call.callId)
    if (subagent.name !== undefined) {
      this.byAgent.set(subagent.name, draft)
    }
    this.drafts.push(draft)
    return true
  }

  private applyCall(row: MessageRow, { call, thread }: EventOf<'tool.started'>): boolean {
    if (call.subagent !== undefined) {
      return this.start(row, call, call.subagent, thread)
    }
    const target = call.send === undefined ? undefined : this.byAgent.get(call.send.to)
    if (target === undefined) {
      return false
    }
    this.alias(target, call.callId)
    return true
  }

  private applyEnd(row: MessageRow, event: EventOf<'tool.ended'>): boolean {
    const draft = this.byCall.get(event.callId)
    if (draft === undefined) {
      return false
    }
    if (draft.tool_use_id === event.callId) {
      const agentId = event.result.agent?.id
      if (agentId !== undefined) {
        this.byAgent.set(agentId, draft)
      }
      Object.assign(draft, agentResultPatch(draft, row, event))
    } else if (event.status !== 'error') {
      Object.assign(draft, resumed(row))
    }
    return true
  }

  private applyJob(row: MessageRow, event: JobEvent): boolean {
    const callId = callOf(event)
    const draft = (callId === null ? undefined : this.byCall.get(callId)) ?? this.byAgent.get(event.jobId)
    if (!draft) {
      return false
    }
    this.byAgent.set(event.jobId, draft)
    if (event.type === 'job.started' && callId !== null) {
      this.alias(draft, callId)
    }
    Object.assign(draft, { live: true, sdk_task_id: event.jobId }, jobPatch(draft, row, event))
    return true
  }
}

export function deriveSubtasks(rows: readonly MessageRow[], openSince: number | null): SubtaskBrief[] {
  const index = new SubtaskIndex()
  for (const row of rows) {
    index.apply(row)
  }
  return index.briefs(openSince)
}
