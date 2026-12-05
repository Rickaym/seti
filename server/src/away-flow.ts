import os from 'node:os'
import type { PermissionCaution, PermissionRequestKind, Task } from '@seti/shared'
import { FLOW_KINDS, LOCAL_CHECKS, LOCAL_SCRIPTS, type FlowKind } from './away-flow-kinds.js'
import { messagingService, type MessagingService } from './mcp-identity.js'
import { outwardCalls } from './policy/outward.js'
import { insideAny, resolvePath } from './policy/paths.js'
import { plainSteps, type PlainStep } from './policy/plain-shell.js'
import { readOnly } from './policy/read-only.js'
import { ruleEffects } from './rule-effects.js'
import { workingDirs } from './session-options.js'
import { toolServers } from './tool-servers.js'

/** A held call as Flow reads it: what the gate knows before any request shows. */
export interface FlowCall {
  tool: string
  input: Record<string, unknown>
  kind: PermissionRequestKind
  caution?: PermissionCaution | undefined
  /** Where a shell call runs; the agent's folder when unknown. */
  cwd?: string | undefined
}

/** What Flow reads about the agent and the services it reaches. */
export interface FlowContext {
  task: Pick<Task, 'cwd' | 'id'> & { dirs: readonly string[] }
  sandboxed: boolean
  identify: (server: string) => Promise<MessagingService | null>
  /** Whether the server marks the tool read-only and not destructive. */
  readOnlyTool: (server: string, tool: string) => boolean
  /** Whether a rule for the tool would send to people, as Seti's tables tell. */
  sends: (rule: string) => Promise<boolean>
}

const READ_TOOLS = new Set(['Read', 'Glob', 'Grep', 'LS', 'NotebookRead'])
const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit'])
const WEB_TOOLS = new Set(['WebFetch', 'WebSearch'])
const MODE_TOOLS = new Set(['ExitPlanMode', 'EnterPlanMode'])

const OUTSIDE_WORD = /(^[/~])|((^|\/)\.\.(\/|$))/

const dirsOf = (ctx: FlowContext) => [ctx.task.cwd, ...ctx.task.dirs]

/** Whether every path the call names stays inside the agent's folders. */
function pathsInside(input: Record<string, unknown>, ctx: FlowContext): boolean {
  const given = ['file_path', 'path', 'notebook_path'].flatMap((key) => {
    const value = input[key]
    return typeof value === 'string' ? [value] : []
  })
  const home = os.homedir()
  return given.every((place) => insideAny(resolvePath(place, ctx.task.cwd, home), dirsOf(ctx)))
}

/** Whether one step is a known build, test, lint, format or type-check run on paths inside. */
function localCheck(step: PlainStep): boolean {
  const [program = '', first = '', second = ''] = step.words
  const subcommands = LOCAL_CHECKS[program]
  if (subcommands === undefined || step.words.some((word) => OUTSIDE_WORD.test(word))) {
    return false
  }
  if (subcommands === null) {
    return true
  }
  if (!subcommands.includes(first)) {
    return false
  }
  return first !== 'run' && first !== 'exec' ? true : LOCAL_SCRIPTS.has(second)
}

/** A shell line: a read, a local check, or what holds it. */
function shellKind(command: string, call: FlowCall, ctx: FlowContext): FlowKind {
  const cwd = call.cwd ?? ctx.task.cwd
  const home = os.homedir()
  const steps = plainSteps(command, home)
  if (steps === null) {
    return 'unaccounted'
  }
  if (outwardCalls(command, cwd, home).length > 0) {
    return 'writes_out'
  }
  const policy = { mode: 'ask' as const, rules: [], cwd, dirs: dirsOf(ctx), home, classifier: false }
  if (readOnly(command, policy)) {
    return 'read'
  }
  if (!ctx.sandboxed) {
    return 'unsandboxed'
  }
  return steps.every(localCheck) ? 'local_check' : 'other'
}

/** An MCP call: a proved read of an identified server, a send, or something else. */
async function mcpKind(tool: string, ctx: FlowContext): Promise<FlowKind> {
  const [, server = '', ...rest] = tool.split('__')
  const name = rest.join('__')
  if (await ctx.sends(tool)) {
    return 'sends'
  }
  const known = (await ctx.identify(server)) !== null
  return known && ctx.readOnlyTool(server, name) ? 'mcp_read' : 'mcp_other'
}

/** Why the gate held the call, before what the call does is read. */
function heldKind(call: FlowCall): FlowKind | null {
  if (MODE_TOOLS.has(call.tool)) {
    return 'plan'
  }
  if (call.kind === 'review' || call.caution === 'ask_rule') {
    return 'rule_held'
  }
  if (call.kind === 'repeat') {
    return 'repeat'
  }
  if (call.caution === 'outward' || call.caution === 'write') {
    return 'outward'
  }
  return call.caution === 'folder' ? 'outside' : null
}

/** What kind of call it is, for FLOW_KINDS; anything Flow cannot prove reads as held. */
export async function flowKind(call: FlowCall, ctx: FlowContext): Promise<FlowKind> {
  const held = heldKind(call)
  if (held !== null) {
    return held
  }
  if (WEB_TOOLS.has(call.tool)) {
    return 'network'
  }
  if (call.tool === 'Bash' && typeof call.input.command === 'string') {
    return shellKind(call.input.command, call, ctx)
  }
  if (call.tool.startsWith('mcp__')) {
    return mcpKind(call.tool, ctx)
  }
  const inside = pathsInside(call.input, ctx)
  if (READ_TOOLS.has(call.tool)) {
    return inside ? 'read' : 'outside'
  }
  if (EDIT_TOOLS.has(call.tool)) {
    if (!inside) {
      return 'outside'
    }
    return ctx.sandboxed ? 'edit_inside' : 'unsandboxed'
  }
  return 'other'
}

/** Whether Flow may allow a call of this kind once. */
export const flowAllows = (kind: FlowKind): boolean => FLOW_KINDS[kind].allows

/** What Flow reads about the agent, from Seti's own records. */
export function flowContext(task: Task, sandboxed: boolean): FlowContext {
  const servers = toolServers()
  return {
    task: { id: task.id, cwd: task.cwd, dirs: workingDirs(task) },
    sandboxed,
    identify: messagingService,
    readOnlyTool: (server, tool) =>
      servers.get(`mcp__${server}`)?.tools.some((each) => each.name === tool && each.read_only && !each.destructive) ===
      true,
    sends: async (rule) => (await ruleEffects([rule])).some((found) => found.effect === 'sends'),
  }
}
