import type {
  ElicitationRequest,
  ElicitationResult,
  HookCallback,
  HookCallbackMatcher,
  HookEvent,
  HookInput,
  OnElicitation,
} from '@anthropic-ai/claude-agent-sdk'
import type { ElicitValue, McpElicitation, NodeAnswer } from '@seti/shared'

/** Seti's answer to a server's question: allowed with its content, or refused with a note. */
export type ElicitAsk = (elicit: McpElicitation, signal: AbortSignal) => Promise<NodeAnswer<'call.decide'>>

/** MCP calls it follows at once, so calls that never report an end are not kept for long. */
const RUNNING_KEPT = 50

const UNPASSED = (server: string) =>
  `Seti could not pass the ${server} MCP server's question to the user, so it was declined. Tell the user.`

const toolPrefix = (server: string) => `mcp__${server.replace(/[^\w-]/g, '_')}__`

const isValue = (value: unknown): value is ElicitValue =>
  ['string', 'number', 'boolean'].includes(typeof value) ||
  (Array.isArray(value) && value.every((each) => typeof each === 'string'))

/** The answer's fields as MCP takes them: text, numbers, yes or no, and lists of text. */
const contentOf = (input: Record<string, unknown>): Record<string, ElicitValue> =>
  Object.fromEntries(Object.entries(input).filter((entry): entry is [string, ElicitValue] => isValue(entry[1])))

/** Seti's answers to MCP servers' questions, and the hooks that follow the calls they ask about. */
export interface ElicitAnswers {
  hooks: Partial<Record<HookEvent, HookCallbackMatcher[]>>
  onElicitation: OnElicitation
}

/**
 * Hands each question an MCP server asks during a call to Seti through the SDK's own answer, and
 * puts Seti's sentence about a declined one beside the call's result. Claude Code keeps only a
 * decline from an `Elicitation` hook of the SDK's, so the answer cannot come from a hook.
 */
export function elicitAnswers(ask: ElicitAsk): ElicitAnswers {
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
  const onElicitation = async (request: ElicitationRequest, { signal }: { signal: AbortSignal }) => {
    const server = request.serverName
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
      message: request.message,
      mode: request.mode ?? 'form',
      ...(request.url === undefined ? {} : { url: request.url }),
      schema: request.requestedSchema ?? null,
      calls,
    }
    try {
      const verdict = await ask(elicit, signal)
      if (verdict.allow) {
        return { action: 'accept', content: contentOf(verdict.input ?? {}) } satisfies ElicitationResult
      }
      noteFor(verdict.message)
    } catch (e) {
      process.stderr.write(`elicitation answer: ${String(e)}\n`)
      noteFor(UNPASSED(server))
    }
    return { action: 'decline' } satisfies ElicitationResult
  }
  const mcp = (hook: HookCallback): HookCallbackMatcher[] => [{ matcher: 'mcp__.*', hooks: [hook] }]
  return {
    hooks: { PreToolUse: mcp(started), PostToolUse: mcp(ended), PostToolUseFailure: mcp(ended) },
    onElicitation,
  }
}
