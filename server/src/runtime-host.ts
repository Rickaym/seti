import type {
  CanUseTool,
  HookCallback,
  HookCallbackMatcher,
  HookJSONOutput,
  McpServerConfig,
  PermissionResult,
} from '@anthropic-ai/claude-agent-sdk'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  type CallToolResult,
  type ListToolsResult,
} from '@modelcontextprotocol/sdk/types.js'
import { elicitationCall, type NodeAnswer, type Task } from '@seti/shared'
import { decidedServers, decidedTool } from './decided-servers.js'
import { subagentRules } from './house-rules.js'
import { nodeLink } from './node-link.js'
import { bashGuard, guardRefuses, type GuardScope } from './permission-guard.js'
import { ASK_TIMEOUT_S, asRecord, repeatHooks } from './repeat-hooks.js'
import { folderConfigHook } from './runtimes/claude/config-hook.js'
import { editNoteHooks } from './runtimes/claude/edit-note-hooks.js'
import { elicitAnswers } from './runtimes/claude/elicit-hooks.js'
import { callIdOf } from './runtimes/claude/tool-server.js'
import type { DefaultHost, DefaultShapes } from './runtimes/registry.js'
import type { SandboxDirs } from './sandbox-own-dirs.js'
import { sandboxHooks } from './sandbox.js'
import { guardScope } from './session-options.js'
import { shadowHooks } from './shadow-hooks.js'

/**
 * Claude Code adds what a PreCompact hook answers to the summary's instructions, beside any the
 * user gave /compact. The task's instructions are read when it compacts, so edits apply at once.
 */
const compactHook = (instructions: () => Promise<string | null>): HookCallbackMatcher => ({
  hooks: [
    async () => {
      const kept = await instructions()
      return kept === null ? {} : { systemMessage: kept }
    },
  ],
})

type EditNotes = ReturnType<typeof editNoteHooks>

/** Calls it noted at once, so a call nobody asks about is not kept for long. */
const CALLS_KEPT = 500

/** What the PreToolUse hook saw of a call: its shell's folder for a Bash call, and plan mode. */
interface CallPlace {
  cwd?: string
  plans?: boolean
}

/**
 * Where each call runs, as the PreToolUse hook reports it, kept until the call is asked about:
 * the folder of a Bash call, since the shell keeps a `cd` of an earlier call, and plan mode.
 */
function callPlaces() {
  const places = new Map<string, CallPlace>()
  const hook: HookCallback = async (input) => {
    if (input.hook_event_name === 'PreToolUse') {
      places.set(input.tool_use_id, {
        ...(input.tool_name === 'Bash' ? { cwd: input.cwd } : {}),
        ...(input.permission_mode === undefined ? {} : { plans: input.permission_mode === 'plan' }),
      })
      const [oldest] = places.keys()
      if (places.size > CALLS_KEPT && oldest !== undefined) {
        places.delete(oldest)
      }
    }
    return Promise.resolve({})
  }
  const take = (id: string): CallPlace => {
    const place = places.get(id)
    places.delete(id)
    return place ?? {}
  }
  return { matcher: { hooks: [hook] } satisfies HookCallbackMatcher, take }
}

type CallPlaces = ReturnType<typeof callPlaces>

/**
 * Decides each tool call the runtime would ask about by asking the control plane, and keeps its
 * note of the user's edits for the agent once the call has run.
 */
const decideByAsking =
  (
    taskId: string,
    session: AbortSignal,
    { edits, places }: { edits: EditNotes; places: CallPlaces },
    decided: ReadonlySet<string>,
  ): CanUseTool =>
  async (tool, input, { signal, ...options }) => {
    if (decidedTool(decided, tool)) {
      // The control plane decides this call when it reaches the relay, on what it runs with.
      return { behavior: 'allow', updatedInput: input }
    }
    const both = AbortSignal.any([signal, session])
    const asked = { tool, input, options, ...places.take(options.toolUseID) }
    const { result, context } = await nodeLink.ask(taskId, 'permission.ask', asked, both)
    edits.keep(options.toolUseID, context)
    // The control plane answered with what canUseToolFor decided.
    return result as PermissionResult
  }

const UNCHECKED = 'Seti could not check its review rules, so it held this call back. Tell the user.'

const UNCHECKED_PUSH = 'Seti could not check where this command pushes, so it held it back. Tell the user.'

const held = (reason: string): HookJSONOutput => ({
  hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason },
})

/**
 * A PreToolUse hook that holds each MCP call a review rule names until the user answers; when the
 * control plane cannot say, the call is held back.
 */
function reviewHook(taskId: string, session: AbortSignal, decided: ReadonlySet<string>): HookCallbackMatcher {
  const hook: HookCallback = async (input, _toolUseId, { signal }) => {
    if (input.hook_event_name !== 'PreToolUse' || decidedTool(decided, input.tool_name)) {
      return {}
    }
    const call = { tool: input.tool_name, id: input.tool_use_id, input: asRecord(input.tool_input) }
    try {
      const { output } = await nodeLink.ask(taskId, 'review.ask', call, AbortSignal.any([signal, session]))
      // The control plane answered with what reviewCall decided.
      return output as HookJSONOutput
    } catch (e) {
      process.stderr.write(`review hook: task ${taskId}: ${String(e)}\n`)
      return held(UNCHECKED)
    }
  }
  return { matcher: 'mcp__.*', hooks: [hook], timeout: ASK_TIMEOUT_S }
}

/**
 * A PreToolUse hook that holds a command pushing outside the user's organisations until the user
 * answers, in Bypass too; when the control plane cannot say, the command is held back.
 */
function pushHook(taskId: string, session: AbortSignal): HookCallbackMatcher {
  const hook: HookCallback = async (input, _toolUseId, { signal }) => {
    if (input.hook_event_name !== 'PreToolUse') {
      return {}
    }
    const call = { tool: input.tool_name, id: input.tool_use_id, input: asRecord(input.tool_input), cwd: input.cwd }
    try {
      const { output } = await nodeLink.ask(taskId, 'push.ask', call, AbortSignal.any([signal, session]))
      // The control plane answered with what pushCall decided.
      return output as HookJSONOutput
    } catch (e) {
      process.stderr.write(`push hook: task ${taskId}: ${String(e)}\n`)
      return held(UNCHECKED_PUSH)
    }
  }
  return { matcher: 'Bash', hooks: [hook], timeout: ASK_TIMEOUT_S }
}

/**
 * Hooks of every task: the guards, a sandboxed one's WebFetch allowlist, rules for subagents, and
 * the task's compaction instructions.
 */
function sessionHooks(
  task: Task,
  scope: GuardScope,
  session: AbortSignal,
  decided: ReadonlySet<string>,
): DefaultShapes['hooks'] {
  const taskId = task.id
  const { sandboxed } = scope
  const refused = async (command: string, reason: string) =>
    nodeLink.journal(taskId, { type: 'guard.refused', command, reason })
  const guard = bashGuard(scope, refused)
  const hosts = async () => (await nodeLink.ask(taskId, 'sandbox.hosts', {})).hosts
  const sandbox = sandboxed ? (sandboxHooks(hosts).PreToolUse ?? []) : []
  const repeat = repeatHooks({
    taskId,
    session,
    refused: (tool, input) => guardRefuses(tool, input, scope),
    ask: async (call, results, signal) => nodeLink.ask(taskId, 'repeat.ask', { ...call, results }, signal),
  })
  const PreToolUse = [
    guard,
    ...sandbox,
    reviewHook(taskId, session, decided),
    pushHook(taskId, session),
    ...(repeat.PreToolUse ?? []),
  ]
  const instructions = async () => (await nodeLink.ask(taskId, 'hook.compact', {})).instructions
  return {
    ...repeat,
    PreToolUse,
    SubagentStart: [subagentRules()],
    PreCompact: [compactHook(instructions)],
    ...(sandboxed ? { ConfigChange: [folderConfigHook] } : {}),
  }
}

type ListedServer = NodeAnswer<'tools.list'>['servers'][number]

/** Serves a listed server's tools in this process; each call runs on the control plane. */
function hostedServer(taskId: string, { name, tools }: ListedServer): McpServerConfig {
  const instance = new McpServer({ name, version: '1.0.0' }, { capabilities: { tools: {} } })
  // The control plane listed them with an MCP client of the server itself.
  const listed = { tools } as ListToolsResult
  instance.server.setRequestHandler(ListToolsRequestSchema, () => listed)
  instance.server.setRequestHandler(CallToolRequestSchema, async ({ params }, { signal }) => {
    const callId = callIdOf(params._meta)
    const call = {
      server: name,
      tool: params.name,
      args: params.arguments ?? {},
      ...(callId === undefined ? {} : { call_id: callId }),
    }
    // The control plane answered with the server's own MCP result.
    return (await nodeLink.ask(taskId, 'tool.call', call, signal)).result as CallToolResult
  })
  return { type: 'sdk', name, instance }
}

type Hooks = DefaultShapes['hooks']

/** Both sets of hooks, each event's matchers in order. */
function withHooks(first: Hooks, second: Hooks): Hooks {
  const events = [...new Set([...Object.keys(first), ...Object.keys(second)])] as (keyof Hooks)[]
  return Object.fromEntries(events.map((event) => [event, [...(first[event] ?? []), ...(second[event] ?? [])]]))
}

/**
 * What Seti answers for a task's session while its turns wait, until the session ends. Seti's own
 * permission evaluator runs beside, in shadow, and changes no answer.
 */
export async function sessionHost(
  task: Task,
  sandboxed: boolean,
  session: AbortSignal,
  sandboxDirs: SandboxDirs | null = null,
): Promise<DefaultHost> {
  const { servers } = await nodeLink.ask(task.id, 'tools.list', {})
  const decided = decidedServers(servers)
  const shadow = shadowHooks(task, sandboxed, session, sandboxDirs)
  const edits = editNoteHooks()
  const places = callPlaces()
  const notes = { PostToolUse: edits.PostToolUse, PostToolUseFailure: edits.PostToolUseFailure }
  const elicit = elicitAnswers(async (asked, signal) =>
    nodeLink.ask(task.id, 'call.decide', { call: elicitationCall(asked) }, AbortSignal.any([signal, session])),
  )
  const checks = sessionHooks(task, guardScope(task, sandboxed, sandboxDirs), session, decided)
  const own = withHooks(withHooks(checks, elicit.hooks), { PreToolUse: [places.matcher] })
  return {
    decide: shadow.observe(decideByAsking(task.id, session, { edits, places }, decided)),
    elicit: elicit.onElicitation,
    hooks: withHooks(withHooks(own, notes), shadow.hooks),
    toolServers: Object.fromEntries(servers.map((server) => [server.name, hostedServer(task.id, server)])),
  }
}
