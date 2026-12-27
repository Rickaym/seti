import { describeChange, hostEntry, sharedToolCallName, type ChangeRequest, type SetiInput } from '@seti/shared'
import { trackChangeSettled } from './analytics/requests.js'
import { audit } from './audit.js'
import { tasks } from './db.js'
import { deliverInputs, wakeTask } from './inputs.js'
import { connectionsNow } from './live-connections.js'
import { mcpToolPrefix, probedTools } from './mcp-off-context.js'
import { liveVariableText } from './sandbox-env-file.js'
import { auditTool } from './shared-tools.js'
import { refreshBlocked } from './task-blocked.js'
import { noteAfterTools } from './tools-pending.js'

type Outcome = Exclude<SetiInput['kind'], 'back' | 'answered' | 'work_stopped'>

/** How an allowed connection reached the agent: whether a key is set and its sandbox has it now. */
interface KeyState {
  keySet: boolean
  live: boolean
}

/** What the agent learns of a pasted key: that it is in place, never the key or its length. */
function keyText(env: string, { keySet, live }: KeyState): string {
  const swapped = `a placeholder that Seti's proxy swaps for the key on its hosts${keySet ? '' : ' once the user pastes it'}`
  if (live) {
    return `${liveVariableText(env)} It holds ${swapped}; you never see the value, so never print or ask for it.`
  }
  return `From your next turn your session has $${env}, holding ${swapped}. You never see the value; never print or ask for it.`
}

const NAMED_TOOLS = 5

/** Where the agent finds the server's tools, for a session that has it already. */
function serverText(server: string): string {
  const tools = probedTools(server)
  const more = tools.length > NAMED_TOOLS ? ` and ${String(tools.length - NAMED_TOOLS)} more` : ''
  const named = tools.length === 0 ? '' : ` (${tools.slice(0, NAMED_TOOLS).join(', ')}${more})`
  return `Its tools start with ${mcpToolPrefix(server)}${named}; carry on with what needed them.`
}

/** What the agent learns once its key goes to more hosts: only the hosts it asked for. */
function widenedText(env: string, hosts: readonly string[], live: boolean): { title: string; body: string } {
  const when = live ? 'now adds it there, so retry in this turn' : 'adds it there from your next turn'
  return {
    title: `The user let Seti's proxy send ${env} to ${hosts.join(', ')} as well`,
    body: `Your $${env} placeholder stays the same and Seti's proxy ${when}; never print it.`,
  }
}

function hostText(request: ChangeRequest, entry: string): { title: string; body: string } {
  const who = request.scope === 'all' ? 'every sandboxed agent' : 'you'
  const asked = request.change.kind === 'allow_host' ? hostEntry(request.change) : entry
  const edited = asked === entry ? '' : ` The user allowed ${entry} in place of ${asked}.`
  return {
    title: `The user allowed ${who} to reach ${entry}`,
    body: `The proxy lets the next request through; retry what failed.${edited}`,
  }
}

function allowedText(request: ChangeRequest, key: KeyState, entry: string | null): { title: string; body: string } {
  const { change } = request
  switch (change.kind) {
    case 'allow_host':
      return hostText(request, entry ?? hostEntry(change))
    case 'api_key':
      if (change.widen === true) {
        return widenedText(change.env, change.hosts, key.live)
      }
      if (request.existing !== null) {
        return {
          title: `The user let you use the connection ${request.existing.name}${key.keySet ? ' with a new value' : ''}`,
          body: `It works on ${request.existing.hosts.join(', ')}. ${keyText(change.env, { ...key, keySet: true })}`,
        }
      }
      return {
        title: `The user added the connection ${change.env}${key.keySet ? ' with its key' : ''}`,
        body: keyText(change.env, key),
      }
    case 'mcp_server':
      return { title: `The user turned on the MCP server ${change.server} for you`, body: serverText(change.server) }
    case 'command':
      return {
        title: `The user allowed ${change.line}`,
        body: `${change.description}. It applies from your next turn.`,
      }
    case 'desk':
      return {
        title: 'The user saved the desk you proposed',
        body: 'It is your desk now; its brief reaches you from your next turn while the desk is on.',
      }
    case 'shared_tool':
      return {
        title: `The user published your shared tool ${change.name}`,
        body:
          `Agents get it as the tool ${sharedToolCallName(change.name)} from their next turn, each only ` +
          'when its credential has the variables the tool needs.',
      }
  }
}

function textOf(
  request: ChangeRequest,
  outcome: Outcome,
  key: KeyState,
  entry: string | null,
): { title: string; body: string } {
  const what = describeChange(request.change, request.existing)
  switch (outcome) {
    case 'allowed':
      return allowedText(request, key, entry)
    case 'denied':
      return {
        title: `The user denied your request for ${what}`,
        body: 'Do not ask for it again; find another way, or ask the user in chat why.',
      }
    case 'expired':
      return {
        title: `Your request for ${what} expired unanswered`,
        body: 'Ask again only if you still need it.',
      }
  }
}

const AUDIT_KINDS = {
  allowed: 'task.change_allowed',
  denied: 'task.change_denied',
  expired: 'task.change_expired',
} as const

/** Records the answer; a tool's publishing records itself, and its denial goes by name and hash. */
async function auditOutcome(request: ChangeRequest, outcome: Outcome, title: string, entry: string | null) {
  trackChangeSettled(request, outcome)
  const what = describeChange(request.change, request.existing)
  const verbs = { allowed: 'Allowed', denied: 'Denied', expired: 'Expired' } as const
  const summary = `${verbs[outcome]} the request of task "${title}" for ${what}`
  if (request.change.kind === 'shared_tool' && outcome !== 'expired') {
    if (outcome === 'denied') {
      const tool = { name: request.change.name, sha256: request.change.snapshot.sha256 }
      await auditTool({ kind: 'shared_tool.denied', tool, summary, taskId: request.task_id, requestId: request.id })
    }
    return
  }
  await audit.record({
    actor: outcome === 'expired' ? 'system' : 'user',
    kind: AUDIT_KINDS[outcome],
    subject_type: 'task',
    subject_id: request.task_id,
    summary,
    detail: {
      title,
      request_id: request.id,
      change: what,
      kind: request.change.kind,
      ...(request.change.kind === 'command' ? { command: request.change.line } : {}),
      ...(request.scope === null ? {} : { scope: request.scope }),
      ...(entry === null ? {} : { allowed: entry }),
    },
  })
}

/**
 * Records how a request ended, tells the agent as an update, and takes it off the agent's reason
 * line. An expiry is Seti's; an answer is the user's, so the agent gets it without the wait that
 * groups updates. keySet means the user pasted the key on Allow. An allowed connection reaches
 * the agent's running sandbox before the update does. An allowed MCP server's answer waits until
 * the server reached the agent's process, and then says how it connected. `entry` is the
 * allowlist entry an allowed host request added, which the user may have edited from the ask.
 */
export async function closeRequest(
  request: ChangeRequest,
  outcome: Outcome,
  keySet = false,
  entry: string | null = null,
): Promise<void> {
  const task = await tasks.get(request.task_id)
  const title = task?.title ?? request.task_id
  const what = describeChange(request.change, request.existing)
  await auditOutcome(request, outcome, title, entry)
  const live =
    outcome === 'allowed' && request.change.kind === 'api_key' && task !== undefined && (await connectionsNow(task))
  const text = textOf(request, outcome, { keySet, live }, entry)
  const input: SetiInput = {
    source: 'seti',
    kind: outcome,
    request_id: request.id,
    subject: what,
    title: text.title,
    body: text.body,
    url: null,
  }
  const waits = outcome === 'allowed' && request.change.kind === 'mcp_server'
  const held = waits && (await noteAfterTools(request.task_id, input))
  if (!held) {
    await deliverInputs(request.task_id, [input])
  }
  await refreshBlocked(request.task_id)
  if (outcome !== 'expired' && !held) {
    await wakeTask(request.task_id)
  }
}
