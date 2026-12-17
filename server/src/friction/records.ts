import { createHash } from 'node:crypto'
import { payloadEvents, type FrictionFields, type RuntimeEvent, type ToolKind } from '@seti/shared'
import { signInServer } from '../mcp-stand-in.js'
import { callHash } from '../permission-grants.js'
import type { FrictionAuditRow, FrictionMessageRow, FrictionRequestRow } from '../store/friction.js'
import {
  callShape,
  commandOf,
  commandPrefix,
  errorFields,
  frictionHost,
  frictionPort,
  frictionTool,
  type CallShape,
} from './fields.js'

type EndStatus = 'ok' | 'error' | 'denied' | 'cancelled'

interface Base {
  /** The transcript row that shows it, or the row just before it for a record kept elsewhere. */
  ref: number
  at: string
}

/**
 * What the detectors read: the transcript, requests and audit events reduced to tool names,
 * argument hashes, command words and structured error fields. No text reaches a detector.
 */
export type FrictionRecord = Base &
  (
    | {
        type: 'call'
        thread: string
        callId: string
        tool: string
        kind: ToolKind
        shape: CallShape
        prefix: string | null
        /** It waits on or reads back other work, so repeating it is not a loop. */
        polling: boolean
        /** It searches the tools the agent can load, not its files. */
        toolSearch: boolean
        /** The key Away files a denial of this exact call under; kept in memory, never stored. */
        askKey: string
        /** A stand-in tool of an MCP server that needs the user's sign-in, which Seti always refuses. */
        signIn: boolean
      }
    | { type: 'end'; thread: string; callId: string; status: EndStatus; fields: FrictionFields }
    | { type: 'policy'; callId: string; tool: string; classifier: boolean }
    | { type: 'turn_end'; thread: string; status: 'ok' | 'error' | 'interrupted'; fields: FrictionFields; ms: number }
    | { type: 'prompt'; owner: boolean; interrupted: boolean; retry: boolean; hash: string; words: number }
    | { type: 'interrupt'; thread: string }
    | { type: 'host'; host: string; port: number | undefined; count: number }
    | { type: 'resumed' }
    | {
        type: 'request'
        /** The call it asked about, where the runtime names one. */
        callId: string | null
        tool: string
        prefix: string | null
        outcome: 'approved' | 'denied' | 'timed_out' | null
        decidedAt: string | null
      }
    | {
        type: 'audit'
        kind: 'write_held' | 'api_key' | 'limit'
        host: string | null
        limitKind: 'plan' | 'burst' | null
      }
  )

const record = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {}

function parse(text: string): Record<string, unknown> {
  try {
    return record(JSON.parse(text))
  } catch {
    return {}
  }
}

const textHash = (text: string) =>
  createHash('sha256').update(text.trim().toLowerCase().replace(/\s+/g, ' ')).digest('hex').slice(0, 16)

const prefixOf = (tool: string, input: unknown): string | null => {
  const command = tool === 'Bash' ? commandOf(input) : null
  return command === null ? null : commandPrefix(command)
}

type EventOf<T extends RuntimeEvent['type']> = Extract<RuntimeEvent, { type: T }>

const POLLING = new Set(['output', 'watch'])
/** Commands that wait on or read back other work, such as CI, so running them again is no loop. */
const POLLING_COMMANDS = new Set(['gh pr checks', 'gh run view', 'gh run watch', 'sleep'])

function fromCall(event: EventOf<'tool.started'>, base: Base, shapes: Map<string, CallShape>): FrictionRecord {
  const { call } = event
  const shape = callShape(call.input)
  shapes.set(call.callId, shape)
  const command = call.kind === 'shell' ? call.shell?.command : undefined
  const prefix = command === undefined ? null : commandPrefix(command)
  return {
    ...base,
    type: 'call',
    thread: event.thread,
    callId: call.callId,
    tool: frictionTool(call.name),
    kind: call.kind,
    shape,
    prefix,
    polling: POLLING.has(call.shell?.action ?? '') || call.kind === 'subagent' || POLLING_COMMANDS.has(prefix ?? ''),
    toolSearch: call.search?.tools === true,
    askKey: `permission:${callHash(call.name, record(call.input))}`,
    signIn: signInServer(call.name) !== null,
  }
}

function fromEnd(event: EventOf<'tool.ended'>, base: Base, shapes: Map<string, CallShape>): FrictionRecord {
  const shape = shapes.get(event.callId) ?? callShape(null)
  const fields = event.status === 'error' ? errorFields(event.result.text, event.result.exitCode, shape) : {}
  return { ...base, type: 'end', thread: event.thread, callId: event.callId, status: event.status, fields }
}

function fromTurnEnd(event: EventOf<'turn.ended'>, base: Base): FrictionRecord {
  const failed = event.status === 'error'
  return {
    ...base,
    type: 'turn_end',
    thread: event.thread,
    status: event.status,
    fields: {
      ...(failed && event.ending !== undefined ? { ending: event.ending } : {}),
      ...(failed && event.apiStatus !== undefined ? { http: event.apiStatus } : {}),
    },
    ms: event.durationMs ?? 0,
  }
}

/** Reads one runtime event into a record; `shapes` keeps each call's arguments for its end. */
function fromEvent(event: RuntimeEvent, base: Base, shapes: Map<string, CallShape>): FrictionRecord | null {
  if (event.type === 'tool.started') {
    return fromCall(event, base, shapes)
  }
  if (event.type === 'tool.ended') {
    return fromEnd(event, base, shapes)
  }
  if (event.type === 'policy.denied') {
    const tool = frictionTool(event.tool)
    return { ...base, type: 'policy', callId: event.callId, tool, classifier: event.classifier === true }
  }
  if (event.type === 'notice') {
    return event.code === 'interrupted' ? { ...base, type: 'interrupt', thread: event.thread } : null
  }
  return event.type === 'turn.ended' ? fromTurnEnd(event, base) : null
}

function fromPrompt(row: FrictionMessageRow, base: Base): FrictionRecord {
  const payload = parse(row.payload)
  const text = typeof payload.text === 'string' ? payload.text : ''
  return {
    ...base,
    type: 'prompt',
    owner: payload.auto !== true && payload.from === undefined,
    interrupted: payload.interrupted === true,
    retry: payload.retry === true,
    hash: textHash(text),
    words: text.split(/\s+/).filter((word) => word !== '').length,
  }
}

function fromNote(row: FrictionMessageRow, base: Base): FrictionRecord | null {
  const payload = parse(row.payload)
  if (payload.resumed === true) {
    return { ...base, type: 'resumed' }
  }
  const host = payload.refused_reason === 'machine' ? null : frictionHost(payload.refused_host)
  if (host === null) {
    return null
  }
  const count = typeof payload.refused_count === 'number' && payload.refused_count > 0 ? payload.refused_count : 1
  return { ...base, type: 'host', host, port: frictionPort(payload.refused_port) ?? 443, count: Math.round(count) }
}

/** The records of a page of transcript rows, in order. */
export function messageRecords(rows: readonly FrictionMessageRow[], shapes: Map<string, CallShape>): FrictionRecord[] {
  return rows.flatMap((row) => {
    const base = { ref: row.id, at: row.created_at }
    if (row.kind === 'prompt') {
      return [fromPrompt(row, base)]
    }
    if (row.kind === 'seti') {
      return [fromNote(row, base)].filter((one) => one !== null)
    }
    return payloadEvents(row.payload, row.runtime)
      .map((event) => fromEvent(event, base, shapes))
      .filter((one) => one !== null)
  })
}

function outcomeOf(row: FrictionRequestRow): 'approved' | 'denied' | 'timed_out' | null {
  if (row.timed_out) {
    return 'timed_out'
  }
  if (row.state === 'allowed') {
    return 'approved'
  }
  return row.state === 'denied' ? 'denied' : null
}

export function requestRecords(rows: readonly FrictionRequestRow[]): FrictionRecord[] {
  return rows.map((row) => {
    const tool = frictionTool(row.tool_name)
    return {
      ref: 0,
      at: row.created_at,
      type: 'request',
      callId: row.call_id,
      tool,
      prefix: prefixOf(row.tool_name, parse(row.input)),
      outcome: outcomeOf(row),
      decidedAt: row.decided_at,
    }
  })
}

const AUDIT_KINDS: Record<string, 'write_held' | 'api_key' | 'limit'> = {
  'task.egress_write_held': 'write_held',
  'task.api_key_blocked': 'api_key',
  'task.limit_continued': 'limit',
}

export function auditRecords(rows: readonly FrictionAuditRow[]): FrictionRecord[] {
  return rows.flatMap((row) => {
    const kind = AUDIT_KINDS[row.kind]
    if (kind === undefined) {
      return []
    }
    const detail = parse(row.detail)
    const limitKind = detail.kind === 'plan' || detail.kind === 'burst' ? detail.kind : null
    return [{ ref: 0, at: row.at, type: 'audit', kind, host: frictionHost(detail.host), limitKind }]
  })
}

/**
 * Every record in time order, transcript rows first at a tie. A record kept outside the
 * transcript points at the last row before it, or the first row when none came before.
 */
export function mergeRecords(messages: readonly FrictionRecord[], others: readonly FrictionRecord[]): FrictionRecord[] {
  const sorted = [...others].sort((a, b) => a.at.localeCompare(b.at))
  const merged: FrictionRecord[] = []
  let index = 0
  let lastRef = messages[0]?.ref ?? 0
  for (const message of messages) {
    while (index < sorted.length && (sorted[index]?.at ?? '') < message.at) {
      const other = sorted[index]
      if (other !== undefined) {
        merged.push({ ...other, ref: lastRef })
      }
      index += 1
    }
    merged.push(message)
    lastRef = message.ref
  }
  for (const other of sorted.slice(index)) {
    merged.push({ ...other, ref: lastRef })
  }
  return merged
}
