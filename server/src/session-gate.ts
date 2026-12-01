import { randomUUID } from 'node:crypto'
import type { NodeAnswer, ToolCall } from '@seti/shared'
import { decideSetiCall } from './codex-decide.js'
import { QUESTION_TOOL } from './question-tool.js'

type Verdict = NodeAnswer<'call.decide'>

/** Calls Seti allowed when the agent's runtime asked about them, by task, each until it runs. */
const approved = new Map<string, Map<string, number>>()

/** The value with every object's keys in order, so equal arguments read the same. */
const ordered = (value: unknown): unknown => {
  if (Array.isArray(value)) {
    return value.map(ordered)
  }
  if (typeof value !== 'object' || value === null) {
    return value
  }
  const entries = Object.entries(value).sort(([a], [b]) => a.localeCompare(b, 'en'))
  return Object.fromEntries(entries.map(([key, inner]) => [key, ordered(inner)]))
}

const keyOf = (tool: string, input: unknown) => `${tool}\n${JSON.stringify(ordered(input ?? {}))}`

/** Notes that Seti allowed this call, named as the runtime names it, with these arguments. */
export function noteApproved(taskId: string, tool: string, input: unknown): void {
  const calls = approved.get(taskId) ?? new Map<string, number>()
  approved.set(taskId, calls)
  const key = keyOf(tool, input)
  calls.set(key, (calls.get(key) ?? 0) + 1)
}

/** Forgets the task's approvals, as its session ended. */
export function forgetApproved(taskId: string): void {
  approved.delete(taskId)
}

/** True, once, for a call Seti allowed with exactly these arguments. */
function takeApproved(taskId: string, tool: string, input: unknown): boolean {
  const calls = approved.get(taskId)
  const key = keyOf(tool, input)
  const count = calls?.get(key) ?? 0
  if (calls === undefined || count === 0) {
    return false
  }
  if (count === 1) {
    calls.delete(key)
  } else {
    calls.set(key, count - 1)
  }
  return true
}

/**
 * Seti's decision on a call of its own tools for a session, on the arguments it would run with:
 * the control plane never runs a tool on the runtime's word alone (PERM-18). Every such call
 * arrives through `callSessionTool`: the seti tools by control level, mods' among them, decided
 * here, and host servers, decided in host-relay.ts. A call Seti allowed when the runtime asked
 * runs once; any other is decided here, except Seti's question, which asks the user by itself.
 * Shared tools run in the sandbox and never reach it.
 */
export async function gateSessionCall(
  taskId: string,
  call: { server: string; tool: string; args: Record<string, unknown> },
  signal: AbortSignal,
): Promise<Verdict> {
  const name = `mcp__${call.server}__${call.tool}`
  if (name === `mcp__seti__${QUESTION_TOOL}`) {
    return { allow: true }
  }
  if (takeApproved(taskId, name, call.args)) {
    return { allow: true }
  }
  const asked: ToolCall = {
    callId: `seti-${randomUUID()}`,
    kind: 'mcp',
    name,
    input: call.args,
    mcp: { server: call.server, tool: call.tool },
  }
  return decideSetiCall(taskId, asked, signal)
}
