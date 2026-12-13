import os from 'node:os'
import path from 'node:path'
import { isMarkedService, type PermissionCaution, type PermissionRequestKind, type Task } from '@seti/shared'
import { agentPaths } from './agent-paths.js'
import { FLOW_KINDS, PROTECTED_NAMES, RUNS_CODE, type FlowKind } from './away-flow-kinds.js'
import { shadowedFor } from './mcp-folder-servers.js'
import { messagingService, type MessagingService } from './mcp-identity.js'
import { within } from './path-within.js'
import { outwardCalls } from './policy/outward.js'
import { insideAny, resolvePath } from './policy/paths.js'
import { plainSteps } from './policy/plain-shell.js'
import { readOnly } from './policy/read-only.js'
import { EDIT_TOOLS, READ_TOOLS } from './read-kinds.js'
import { ruleEffects } from './rule-effects.js'
import { workingDirs } from './session-options.js'
import { toolServers } from './tool-servers.js'
import { SETI_FILES } from './workspace/dir.js'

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
  /** Files Seti writes in the agent's folders, which only Seti changes. */
  setiFiles: readonly string[]
  sandboxed: boolean
  /** The service Seti identified a server as; never a user's mark, which only adds holds. */
  identify: (server: string) => Promise<MessagingService | null>
  /** Whether the server marks the tool read-only and not destructive. */
  readOnlyTool: (server: string, tool: string) => boolean
  /** Whether a rule for the tool would send to people, as Seti's tables tell. */
  sends: (rule: string) => Promise<boolean>
}

const WEB_TOOLS = new Set(['WebFetch', 'WebSearch'])
const MODE_TOOLS = new Set(['ExitPlanMode', 'EnterPlanMode'])

const dirsOf = (ctx: FlowContext) => [ctx.task.cwd, ...ctx.task.dirs]

/** The paths a file call names, resolved against the agent's folder. */
function pathsOf(input: Record<string, unknown>, ctx: FlowContext): string[] {
  const home = os.homedir()
  return ['file_path', 'path', 'notebook_path'].flatMap((key) => {
    const value = input[key]
    return typeof value === 'string' ? [resolvePath(value, ctx.task.cwd, home)] : []
  })
}

/** Whether a path changes what runs outside the sandbox or on the next start, or is Seti's own. */
function protectedPath(place: string, ctx: FlowContext): boolean {
  const seti = ctx.setiFiles.some((file) => within(place, file))
  return seti || place.split('/').some((part) => PROTECTED_NAMES.has(part))
}

/** A file edit: inside the agent's folders, on none it must not touch, in the sandbox. */
function editKind(places: readonly string[], ctx: FlowContext): FlowKind {
  if (!places.every((place) => insideAny(place, dirsOf(ctx)))) {
    return 'outside'
  }
  if (places.some((place) => protectedPath(place, ctx))) {
    return 'protected_file'
  }
  return ctx.sandboxed ? 'edit_inside' : 'unsandboxed'
}

/** A shell line: a read on Seti's read-only list, or what holds it. */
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
  return steps.some((step) => RUNS_CODE.has(step.words[0] ?? '')) ? 'runs_code' : 'other'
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
  if (call.kind === 'egress' || call.caution === 'outward' || call.caution === 'write') {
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
  const places = pathsOf(call.input, ctx)
  if (READ_TOOLS.has(call.tool)) {
    return places.every((place) => insideAny(place, dirsOf(ctx))) ? 'read' : 'outside'
  }
  return EDIT_TOOLS.has(call.tool) ? editKind(places, ctx) : 'other'
}

/** Whether Flow may allow a call of this kind once. */
export const flowAllows = (kind: FlowKind): boolean => FLOW_KINDS[kind].allows

/** What Flow reads about the agent, from Seti's own records. */
export function flowContext(task: Task, sandboxed: boolean): FlowContext {
  const servers = toolServers()
  const own = agentPaths(task)
  return {
    task: { id: task.id, cwd: task.cwd, dirs: workingDirs(task) },
    setiFiles: [...SETI_FILES.map((name) => path.join(own.files, name)), own.secrets],
    sandboxed,
    identify: async (server) => {
      const service = await messagingService(server)
      return isMarkedService(service) || (await shadowedFor(task.id, server)) ? null : service
    },
    readOnlyTool: (server, tool) =>
      servers.get(`mcp__${server}`)?.tools.some((each) => each.name === tool && each.read_only && !each.destructive) ===
      true,
    sends: async (rule) => (await ruleEffects([rule])).some((found) => found.effect === 'sends'),
  }
}
