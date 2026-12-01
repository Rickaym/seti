import type { RuntimeEvent, ToolCall, UsageKind } from '@seti/shared'

/** A name Seti counts: letters, digits and a few separators, short; anything else is `other`. */
const SAFE_NAME = /^[A-Za-z0-9][\w.:-]{0,63}$/
const OTHER = 'other'
const SETI_SERVER = 'seti'
const SKILL_TOOL = 'Skill'
/** A slash command typed at the start of a prompt, as in `/review 12`; a path is not one. */
const TYPED_COMMAND = /^\s*\/([A-Za-z0-9][\w.:-]*)(?:\s|$)/

export interface UsageName {
  kind: UsageKind
  name: string
}

export interface UsageCounts {
  calls: number
  errors: number
  asks: number
  asks_denied: number
  refused: number
}

/** One roll-up row's key and what to add to it. */
export interface UsageEntry extends UsageName, UsageCounts {
  day: string
  runtime: string
}

export interface HourEntry {
  day: string
  hour: number
  calls: number
}

export const safeName = (name: string): string => (SAFE_NAME.test(name) ? name : OTHER)

/** An MCP tool's server and tool from a name such as `mcp__slack__send_message`, or null. */
function mcpParts(name: string): { server: string; tool: string } | null {
  const parts = name.split('__')
  const [prefix, server] = parts
  return prefix === 'mcp' && server !== undefined && parts.length >= 3
    ? { server, tool: parts.slice(2).join('__') }
    : null
}

function fromMcp(mcp: { server: string; tool: string }): UsageName {
  return mcp.server === SETI_SERVER
    ? { kind: 'seti', name: safeName(mcp.tool) }
    : { kind: 'mcp', name: `${safeName(mcp.server)}/${safeName(mcp.tool)}` }
}

/** The kind and name a tool counts under from its name alone, as a permission names it. */
export function toolName(name: string): UsageName {
  const mcp = mcpParts(name)
  return mcp === null ? { kind: 'builtin', name: safeName(name) } : fromMcp(mcp)
}

function skillOf(input: unknown): string | null {
  const skill = typeof input === 'object' && input !== null ? (input as { skill?: unknown }).skill : undefined
  return typeof skill === 'string' ? skill : null
}

/** The kind and name a call counts under; of its input only a skill's name is read. */
export function callName(call: ToolCall): UsageName {
  if (call.mcp !== undefined) {
    return fromMcp(call.mcp)
  }
  const skill = call.name === SKILL_TOOL ? skillOf(call.input) : null
  return skill === null ? toolName(call.name) : { kind: 'skill', name: safeName(skill) }
}

/** The command a prompt's text starts with, or null. */
export function typedCommand(text: string): string | null {
  const name = TYPED_COMMAND.exec(text)?.[1]
  return name === undefined ? null : safeName(name)
}

const ZERO: UsageCounts = { calls: 0, errors: 0, asks: 0, asks_denied: 0, refused: 0 }

const dayOf = (at: string) => at.slice(0, 10)
const hourOf = (at: string) => Number(at.slice(11, 13))

/** Counts for one agent, summed by roll-up key, before they are written in one statement. */
export class UsageTally {
  readonly entries = new Map<string, UsageEntry>()
  readonly hours = new Map<string, HourEntry>()
  /** Calls started in what was read and not ended in it, by call id, to their entry's key. */
  readonly open = new Map<string, string>()
  /** Ends of calls started before what was read, by call id: true for an error. */
  readonly ended = new Map<string, boolean>()

  get empty(): boolean {
    return this.entries.size === 0 && this.ended.size === 0
  }

  add(at: string, runtime: string, name: UsageName, counts: Partial<UsageCounts>): string {
    const day = dayOf(at)
    const key = [day, runtime, name.kind, name.name].join('\u0000')
    const entry = this.entries.get(key) ?? { ...ZERO, day, runtime, ...name }
    for (const field of Object.keys(ZERO) as (keyof UsageCounts)[]) {
      entry[field] += counts[field] ?? 0
    }
    this.entries.set(key, entry)
    if (name.kind !== 'command' && counts.calls !== undefined && counts.calls > 0) {
      const hourKey = `${day} ${String(hourOf(at))}`
      const hour = this.hours.get(hourKey) ?? { day, hour: hourOf(at), calls: 0 }
      hour.calls += counts.calls
      this.hours.set(hourKey, hour)
    }
    return key
  }

  /** Counts a row's tool calls and their errors, subagents' calls included. */
  events(at: string, runtime: string, events: readonly RuntimeEvent[]): void {
    for (const event of events) {
      if (event.type === 'tool.started') {
        this.open.set(event.call.callId, this.add(at, runtime, callName(event.call), { calls: 1 }))
      } else if (event.type === 'tool.ended') {
        this.end(event.callId, event.status === 'error')
      }
    }
  }

  /** Counts a slash command the user typed at the start of a prompt. */
  prompt(at: string, runtime: string, text: string): void {
    const name = typedCommand(text)
    if (name !== null) {
      this.add(at, runtime, { kind: 'command', name }, { calls: 1 })
    }
  }

  private end(callId: string, error: boolean): void {
    const key = this.open.get(callId)
    if (key === undefined) {
      this.ended.set(callId, error)
      return
    }
    this.open.delete(callId)
    const entry = this.entries.get(key)
    if (error && entry !== undefined) {
      entry.errors += 1
    }
  }
}
