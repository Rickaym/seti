import type {
  ElicitationHookSpecificOutput,
  HookCallback,
  HookCallbackMatcher,
  HookEvent,
  HookInput,
  HookJSONOutput,
} from '@anthropic-ai/claude-agent-sdk'
import type { McpElicitation, NodeAnswer } from '@seti/shared'
import { ASK_TIMEOUT_S } from '../../repeat-hooks.js'

/** Seti's answer to a server's question: allowed with its content, or refused with a note. */
export type ElicitAsk = (elicit: McpElicitation, signal: AbortSignal) => Promise<NodeAnswer<'call.decide'>>

/** MCP calls it follows at once, so calls that never report an end are not kept for long. */
const RUNNING_KEPT = 50

const UNPASSED = (server: string) =>
  `Seti could not pass the ${server} MCP server's question to the user, so it was declined. Tell the user.`

const toolPrefix = (server: string) => `mcp__${server.replace(/[^\w-]/g, '_')}__`

const answered = (output: Omit<ElicitationHookSpecificOutput, 'hookEventName'>): HookJSONOutput => ({
  hookSpecificOutput: { hookEventName: 'Elicitation', ...output },
})

/**
 * Hooks that hand each question an MCP server asks during a call to Seti instead of letting
 * Claude Code decline it, and put Seti's sentence about a declined one beside the call's result.
 */
export function elicitHooks(ask: ElicitAsk): Partial<Record<HookEvent, HookCallbackMatcher[]>> {
  const running = new Map<string, string>()
  const notes = new Map<string, string>()
  const started: HookCallback = async (input) => {
    if (input.hook_event_name === 'PreToolUse') {
      running.set(input.tool_use_id, input.tool_name)
      const [oldest] = running.keys()
      if (running.size > RUNNING_KEPT && oldest !== undefined) {
        running.delete(oldest)
      }
    }
    return Promise.resolve({})
  }
  const ended: HookCallback = async (input: HookInput) => {
    if (input.hook_event_name !== 'PostToolUse' && input.hook_event_name !== 'PostToolUseFailure') {
      return {}
    }
    running.delete(input.tool_use_id)
    const note = notes.get(input.tool_use_id)
    notes.delete(input.tool_use_id)
    return Promise.resolve(
      note === undefined
        ? {}
        : { hookSpecificOutput: { hookEventName: input.hook_event_name, additionalContext: note } },
    )
  }
  const elicited: HookCallback = async (input, _toolUseId, { signal }) => {
    if (input.hook_event_name !== 'Elicitation') {
      return {}
    }
    const server = input.mcp_server_name
    const calls = [...running].map(([id, tool]) => ({ id, tool }))
    const mine = calls.filter((call) => call.tool.startsWith(toolPrefix(server)))
    const noteFor = (note: string) => {
      const [only] = mine
      if (mine.length === 1 && only !== undefined && note !== '') {
        notes.set(only.id, note)
      }
    }
    const elicit: McpElicitation = {
      server,
      message: input.message,
      mode: input.mode ?? 'form',
      ...(input.url === undefined ? {} : { url: input.url }),
      schema: input.requested_schema ?? null,
      calls,
    }
    try {
      const verdict = await ask(elicit, signal)
      if (verdict.allow) {
        return answered({ action: 'accept', content: verdict.input ?? {} })
      }
      noteFor(verdict.message)
    } catch (e) {
      process.stderr.write(`elicitation hook: ${String(e)}\n`)
      noteFor(UNPASSED(server))
    }
    return answered({ action: 'decline' })
  }
  const mcp = (hook: HookCallback): HookCallbackMatcher[] => [{ matcher: 'mcp__.*', hooks: [hook] }]
  return {
    PreToolUse: mcp(started),
    PostToolUse: mcp(ended),
    PostToolUseFailure: mcp(ended),
    Elicitation: [{ hooks: [elicited], timeout: ASK_TIMEOUT_S }],
  }
}
