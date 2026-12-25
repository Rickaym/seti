import { CITE_HINT, RECEIPT_RULE, type SetiControlLevel, type Task } from '@seti/shared'
import { z } from 'zod'
import { asAgent } from '../access.js'
import { setiPlan } from '../context-plan.js'
import { STARTED_BY_AGENT, WORKERS_OFF } from '../crew/delegate-limits.js'
import { tasks } from '../db.js'
import { errorText } from '../error-text.js'
import { describeIssues } from '../http.js'
import { attachmentServers } from '../mods/gmail-attachments.js'
import { canReadSlack } from '../mods/native-slack.js'
import type { HostTool } from '../runtimes/claude/tool-server.js'
import { scrubValue } from '../scrub.js'
import { MutedRefusal } from '../team-mute.js'
import { deskToolsOf, SHOW_CARD } from './desk-tools.js'
import { leanToolsForAgent, STARTS_AGENTS, toolsForAgent } from './levels.js'
import { noteProcessControl } from './process-control.js'
import type { SetiTool } from './tool.js'
import { leadingOf, workerReach, type Leading } from './workers.js'

/** The name agents see the server by; its tools reach them as mcp__seti__<tool>. */
const SETI_SERVER = 'seti'

/** Long answers are cut here, below Claude Code's own limit, so the agent gets the cut note. */
const RESULT_MAX = 40_000

const toolErrorText = (e: unknown) => {
  if (e instanceof z.ZodError) {
    return describeIssues(e)
  }
  return errorText(e)
}

function textOf(result: unknown): string {
  const text = typeof result === 'string' ? result : JSON.stringify(scrubValue(result), null, 1)
  return text.length <= RESULT_MAX ? text : `${text.slice(0, RESULT_MAX)}\n[Cut at ${String(RESULT_MAX)} characters.]`
}

const REFUSALS: Record<SetiControlLevel, (name: string) => string> = {
  off: () => 'Seti control is off for this agent; the user sets it in its access.',
  self: (name) =>
    `${name} reaches past you and your workers, and your Seti control is Self; the user can give you Full in ` +
    'your access.',
  full: (name) => (name.startsWith('mod_') ? `The mod of ${name} is off now.` : `${name} is not a seti tool.`),
}

/** Why the caller lacks a tool: for one that starts agents, who started it or its Workers switch. */
function refusalOf(caller: Task, name: string): string {
  if (name === SHOW_CARD.name) {
    return 'Your desk is off, so show_card shows nothing; only the user turns a desk on.'
  }
  if (caller.seti_control === 'off' || !STARTS_AGENTS.has(name)) {
    return REFUSALS[caller.seti_control](name)
  }
  return caller.delegated_by === null ? WORKERS_OFF : STARTED_BY_AGENT
}

/**
 * Runs one tool as the calling agent, as the agent's Seti control level at the time of the call
 * has it: a tool beyond that level is refused, and at Self the agent it acts on is the caller
 * or a worker the caller started (`workerReach`).
 */
export async function callSetiTool(
  entry: SetiTool,
  taskId: string,
  args: unknown,
  { signal, callId }: { signal?: AbortSignal | undefined; callId?: string | undefined } = {},
) {
  try {
    const caller = await tasks.get(taskId)
    if (caller === undefined) {
      throw new Error('This agent no longer exists in Seti.')
    }
    const tools = [...toolsForAgent(caller, await leadingOf(caller)), ...(await deskToolsOf(caller.id))]
    const current = tools.find((candidate) => candidate.name === entry.name)
    if (current === undefined) {
      throw new Error(refusalOf(caller, entry.name))
    }
    const ctx = { caller, ...(signal === undefined ? {} : { signal }), ...(callId === undefined ? {} : { callId }) }
    const workers = await workerReach(caller, entry.name, args)
    const result = await asAgent(caller, async () => current.call(args, ctx), workers)
    return { content: [{ type: 'text' as const, text: textOf(result) }] }
  } catch (e) {
    if (e instanceof MutedRefusal) {
      return { content: [{ type: 'text' as const, text: e.message }] }
    }
    return { content: [{ type: 'text' as const, text: toolErrorText(e) }], isError: true }
  }
}

const isSlackTool = (entry: SetiTool) => entry.name.startsWith('mod_native-slack_')
const isAttachmentTool = (entry: SetiTool) => entry.name.startsWith('mod_gmail-attachments_')

/** Keep account tools out of the model's catalog unless an explicit grant backs them. */
async function visibleTools(task: Task, tools: readonly SetiTool[]) {
  const hideGmail = tools.some(isAttachmentTool) && (await attachmentServers(task.id)).length === 0
  const hideSlack = tools.some(isSlackTool) && !(await canReadSlack(task.id))
  const save = 'mod_native-slack_save'
  const hideSave = !hideSlack && tools.some((entry) => entry.name === save) && !(await canReadSlack(task.id, true))
  return tools.filter(
    (entry) =>
      !(hideGmail && isAttachmentTool(entry)) &&
      !(hideSlack && isSlackTool(entry)) &&
      !(hideSave && entry.name === save),
  )
}

export async function sessionTools(task: Task): Promise<readonly SetiTool[]> {
  return visibleTools(task, [...toolsForAgent(task, await leadingOf(task)), ...(await deskToolsOf(task.id))])
}

/** The seti MCP server's tools of one agent's session; every call acts as that agent. */
function setiMcpServer(task: Task, tools: readonly SetiTool[]): readonly HostTool[] {
  return tools.map((entry) => ({
    name: entry.name,
    description: entry.description,
    input: entry.input,
    ...(entry.alwaysLoad === true ? { alwaysLoad: true } : {}),
    call: async (args, signal, callId) => callSetiTool(entry, task.id, args, { signal, callId }),
  }))
}

/**
 * Every session gets the seti server; its tools depend on the agent's Seti control level, and
 * on a small model window they are the lean set Seti's share of it holds.
 */
export async function sessionSetiServers(task: Task): Promise<Record<string, readonly HostTool[]>> {
  noteProcessControl(task)
  const { leanTools } = await setiPlan(task)
  const { full, lean } = await setiToolSets(task)
  return { [SETI_SERVER]: setiMcpServer(task, leanTools ? lean : full) }
}

/** The agent's seti tools, and the lean set it keeps on a small model window. */
export async function setiToolSets(task: Task) {
  const leading = await leadingOf(task)
  const desk = await deskToolsOf(task.id)
  const full = await visibleTools(task, [...toolsForAgent(task, leading), ...desk])
  return {
    full,
    lean: [
      ...leanToolsForAgent(task, leading),
      ...desk,
      ...full.filter((entry) => isAttachmentTool(entry) || isSlackTool(entry)),
    ],
  }
}

const ASK_AT_ONCE =
  'When a task needs access you lack (an MCP server, a host, an API key, a shared tool), call request_change ' +
  'for it at once and carry on with what you can do meanwhile; the user answers with one tap and pastes a key ' +
  'there, never in chat. Do not search memory, transcripts or the filesystem for how it was done before.'

const SHARED_TOOLS =
  'A script of yours that other agents would reuse can become a shared tool the same way: request_change, ' +
  'kind shared_tool.'

const SELF_READS =
  'Your Seti control is Self: the seti MCP tools read Seti (context packs, channels, repos, MCP ' +
  'servers, plugins, the sandbox allowlist) and change only you (title, colour, repos, ' +
  'directories, PRs, packs, role, channel subscriptions), never shared settings.'

const MANAGE_OWN = 'you manage only the workers you started (post_team_chat, read, stop, restart, archive).'

/** Why an agent no agent started cannot start agents, so it can say so instead of guessing. */
const WORKERS_OFF_CONTEXT =
  'Your Workers switch is off, so you cannot start Seti agents; the user can turn on Workers in your ' +
  'Access settings.'

/** What Self adds by how the agent leads workers; one that starts none is told why. */
const SELF_LEADING: Record<Leading, string> = {
  starts:
    `${SELF_READS} You may start workers, on any runtime and model Seti offers, when a task splits into ` +
    `parts that run well apart, and must not when it does not; ${MANAGE_OWN}`,
  keeps: `${SELF_READS} ${WORKERS_OFF_CONTEXT} Meanwhile ${MANAGE_OWN}`,
  none: `${SELF_READS} ${WORKERS_OFF_CONTEXT}`,
}

const FULL_CONTEXT =
  'You have Seti control: the seti MCP tools act on Seti as the EA does (agents, transcripts, ' +
  'group chat, PRs, packs, channels, plugins, MCP servers, settings). Use them for ' +
  'Seti actions instead of asking @ea.'

const STARTED_BY_AGENT_CONTEXT = 'Another agent started you, so you cannot start agents'

const WORKER_SELF =
  `${SELF_READS} ${STARTED_BY_AGENT_CONTEXT}; post_team_chat messages the agent ` +
  'that started you, and your questions still go to the user.'

/** Full, and why the agent cannot start agents when it cannot. */
async function fullContext(task: Task): Promise<string> {
  if (task.delegated_by !== null) {
    return `${FULL_CONTEXT} ${STARTED_BY_AGENT_CONTEXT}.`
  }
  return (await leadingOf(task)) === 'starts' ? FULL_CONTEXT : `${FULL_CONTEXT} ${WORKERS_OFF_CONTEXT}`
}

async function levelContext(task: Task): Promise<string | null> {
  if (task.seti_control === 'off') {
    return null
  }
  if (task.seti_control === 'full') {
    return fullContext(task)
  }
  return task.delegated_by === null ? SELF_LEADING[await leadingOf(task)] : WORKER_SELF
}

/** What every agent hears of receipts, and how to cite when it can send a direct message. */
async function receiptContext(task: Task): Promise<string> {
  const cites = toolsForAgent(task, await leadingOf(task)).some((entry) => entry.name === 'post_team_chat')
  return cites ? `${RECEIPT_RULE} ${CITE_HINT}` : RECEIPT_RULE
}

/** What the agent's system prompt says its seti tools can do, by its Seti control level. */
export async function setiToolsContext(taskId: string): Promise<string | null> {
  const task = await tasks.get(taskId)
  if (task === undefined) {
    return null
  }
  const [context, receipts] = await Promise.all([levelContext(task), receiptContext(task)])
  return context === null ? receipts : `${context} ${ASK_AT_ONCE} ${SHARED_TOOLS} ${receipts}`
}

/** What the agent's system prompt says of its seti tools when a small window holds only a few. */
export async function leanToolsContext(taskId: string): Promise<string | null> {
  const task = await tasks.get(taskId)
  if (task === undefined) {
    return null
  }
  if (task.seti_control === 'off') {
    return RECEIPT_RULE
  }
  const names = (await setiToolSets(task)).lean.map((entry) => entry.name)
  return `Your model's context window is small, so Seti gives you only these seti tools: ${names.join(', ')}. ${ASK_AT_ONCE} ${RECEIPT_RULE}`
}
