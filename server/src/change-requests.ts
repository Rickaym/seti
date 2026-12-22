import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import {
  describeChange,
  fileChangeInput,
  hostEntry,
  isHostPattern,
  REQUEST_RATE_WINDOW_MS,
  urlAllowed,
  widensKey,
  type AllowRefusedHostInput,
  type AnswerChangeInput,
  type ChangeRequest,
  type FileChangeRequest,
  type HostScope,
  type RequestedChange,
  type Task,
} from '@seti/shared'
import { effectiveAccess, setTaskAccess } from './agent-access.js'
import { trackChangeAsked } from './analytics/requests.js'
import { refuseArchived } from './archive-guard.js'
import { audit } from './audit.js'
import { answerIfAway } from './away-answers.js'
import { sandboxed } from './aws-access.js'
import { inBackground } from './background.js'
import { closeRequest } from './change-request-notes.js'
import { now } from './db.js'
import { getDesk, saveDesk } from './desks.js'
import { refuseDelegates } from './ea-guard.js'
import { HttpError } from './http.js'
import { keyAsk, placeKeyRequest } from './key-requests.js'
import { entriesMachineRefusal } from './machine-addresses.js'
import { unloadable } from './mcp-selection.js'
import { recordAck } from './request-acks.js'
import { allowForEveryAgent } from './sandbox-policy.js'
import { applyCommand, proposedChange } from './seti-commands/propose.js'
import { publishedAlready, snapshotProposal } from './shared-tool-proposals.js'
import { auditTool, publishSharedTool } from './shared-tools.js'
import { allowedFor, changeRequests } from './store/change-requests.js'
import { refusedHostLines } from './store/refused-hosts.js'
import { refreshBlocked } from './task-blocked.js'
import { allowTaskHost } from './task-hosts.js'
import { noteUserPart } from './turn-origin.js'

/** How long a request waits for the user before it expires. */
export const REQUEST_TTL_MS = 24 * 60 * 60_000
/** Requests one agent may have waiting at once, and may make in an hour. */
export const PENDING_MAX = 5
const HOURLY_MAX = 10
const EXPIRY_SWEEP_MS = 60_000

/** What filing a request came to: a new request, the same one still waiting, or nothing to ask. */
export type Filed =
  | { outcome: 'filed'; request: ChangeRequest; away: string | null }
  | { outcome: 'waiting'; request: ChangeRequest }
  | { outcome: 'already'; text: string }

const SANDBOX_ONLY =
  'You run unsandboxed, so you reach hosts directly and need no allowlist entry; ask for a key with ask_secret.'

async function mcpItem(task: Task, server: string) {
  const items = (await effectiveAccess(task)).items.filter((item) => item.kind === 'mcp')
  const loose = items.filter((entry) => entry.name.toLowerCase() === server.toLowerCase())
  const item =
    items.find((entry) => entry.id === server || entry.name === server) ?? (loose.length === 1 ? loose[0] : undefined)
  if (item !== undefined) {
    return item
  }
  if (unloadable(server)) {
    throw new HttpError(
      409,
      `No installed plugin or connector provides ${server} now, so turning it on gives no tools. ` +
        'Ask the user in chat if you need it.',
    )
  }
  const names = items.map((entry) => entry.name).join(', ')
  throw new HttpError(404, `No MCP server is named ${server}; Seti has ${names === '' ? 'none' : names}.`)
}

/** Why the agent need not ask, or null when the change is new to it; refuses what cannot apply. */
export async function alreadyHas(
  task: Task,
  change: Exclude<RequestedChange, { kind: 'command' | 'api_key' }>,
): Promise<string | null> {
  switch (change.kind) {
    case 'allow_host': {
      const entries = await allowedFor(task.id)
      const exact = entries.includes(hostEntry(change)) || entries.includes(change.host)
      const covered = !isHostPattern(change.host) && urlAllowed(`https://${hostEntry(change)}/`, entries)
      return exact || covered ? `You can already reach ${hostEntry(change)}; it is already allowed.` : null
    }
    case 'mcp_server':
      return (await mcpItem(task, change.server)).enabled ? `You already have the MCP server ${change.server}.` : null
    case 'shared_tool':
      return (await publishedAlready(change)) ? `The shared tool ${change.name} is published with this code.` : null
    case 'desk':
      return isDeepStrictEqual((await getDesk(task.id)).desk?.definition, change.desk)
        ? 'Your desk is already exactly this.'
        : null
  }
}

async function checkRate(task: Task): Promise<void> {
  if ((await changeRequests.pending(task.id)).length >= PENDING_MAX) {
    throw new HttpError(429, `At most ${String(PENDING_MAX)} of your requests can wait at once; wait for answers.`)
  }
  const since = new Date(Date.now() - REQUEST_RATE_WINDOW_MS).toISOString()
  if ((await changeRequests.countSince(task.id, since)) >= HOURLY_MAX) {
    throw new HttpError(429, `At most ${String(HOURLY_MAX)} requests an hour; ask the user in chat instead.`)
  }
}

/** The change as Seti keeps it: a tool with the script read now, a server by its exact name. */
async function storedChange(task: Task, asked: FileChangeRequest['change']): Promise<RequestedChange> {
  if (asked.kind === 'shared_tool') {
    return snapshotProposal(task, asked)
  }
  if (asked.kind === 'command') {
    const proposed = await proposedChange(task, asked.line)
    return proposed.kind === 'mcp_server' ? storedChange(task, proposed) : proposed
  }
  return asked.kind === 'mcp_server' ? { ...asked, server: (await mcpItem(task, asked.server)).name } : asked
}

/** The hosts a change would let the agent reach. */
const hostsOf = (change: RequestedChange): string[] => {
  if (change.kind === 'allow_host') {
    return [change.host]
  }
  return change.kind === 'api_key' ? change.hosts : []
}

/** The change to file, or why the agent need not ask; refuses what cannot apply. */
async function toAsk(task: Task, change: RequestedChange): Promise<{ already: string } | { change: RequestedChange }> {
  if (
    (change.kind === 'allow_host' || change.kind === 'api_key') &&
    !task.unsandboxed_proxy &&
    !(await sandboxed(task))
  ) {
    throw new HttpError(409, SANDBOX_ONLY)
  }
  const machine = await entriesMachineRefusal(hostsOf(change))
  if (machine !== null) {
    throw new HttpError(400, machine)
  }
  if (change.kind === 'api_key') {
    return keyAsk(task, change)
  }
  const already = change.kind === 'command' ? null : await alreadyHas(task, change)
  return already === null ? { change } : { already }
}

/**
 * Files the agent's request for the user to allow or deny, once per pending change; Away shelves
 * it unless the user files it to allow at once (`shelve` false).
 */
export async function fileChangeRequest(task: Task, input: FileChangeRequest, shelve = true): Promise<Filed> {
  refuseArchived(task)
  const asked = await toAsk(task, await storedChange(task, input.change))
  if ('already' in asked) {
    return { outcome: 'already', text: asked.already }
  }
  const { change } = asked
  const waiting = await changeRequests.pendingSame(task.id, change)
  if (waiting !== undefined) {
    return { outcome: 'waiting', request: waiting }
  }
  await checkRate(task)
  const request = await changeRequests.open({
    id: randomUUID(),
    task_id: task.id,
    change,
    reason: input.reason,
    profile_id: task.profile_id,
    expires_at: new Date(Date.now() + REQUEST_TTL_MS).toISOString(),
  })
  if (request === undefined) {
    throw new HttpError(409, 'The same request is already waiting for the user.')
  }
  await auditFiled(task, request)
  trackChangeAsked(request)
  const what = describeChange(request.change, request.existing)
  const away = shelve
    ? await answerIfAway(task.id, { outcome: 'shelved', key: `change:${request.id}`, what, waits: true })
    : null
  await refreshBlocked(task.id)
  return { outcome: 'filed', request, away }
}

/** Records the request; a proposed tool by its name and hash, never its code. */
async function auditFiled(task: Task, request: ChangeRequest): Promise<void> {
  const summary = `Task "${task.title}" asked for ${describeChange(request.change, request.existing)}`
  if (request.change.kind === 'shared_tool') {
    const tool = { name: request.change.name, sha256: request.change.snapshot.sha256 }
    await auditTool({ kind: 'shared_tool.proposed', tool, summary, taskId: task.id, requestId: request.id })
    return
  }
  await audit.record({
    actor: 'user',
    kind: 'task.change_requested',
    subject_type: 'task',
    subject_id: task.id,
    summary,
    detail: {
      title: task.title,
      request_id: request.id,
      kind: request.change.kind,
      change: describeChange(request.change, request.existing),
      ...(request.change.kind === 'command' ? { command: request.change.line } : {}),
      reason: request.reason,
    },
  })
}

/** The agent's requests that wait for the user, oldest first. */
export const pendingChanges = async (taskId: string) => changeRequests.pending(taskId)

/** The allowlist entry Allow adds: the asked host, or the host or pattern the user typed instead. */
function allowedEntry(request: ChangeRequest, answer: AnswerChangeInput): string | null {
  const edited = answer.decision === 'allow' ? answer.host : undefined
  if (request.change.kind !== 'allow_host') {
    if (edited !== undefined) {
      throw new HttpError(400, 'Only a host request takes a host')
    }
    return null
  }
  return answer.decision === 'allow' ? hostEntry({ ...request.change, host: edited ?? request.change.host }) : null
}

type AllowAnswer = Extract<AnswerChangeInput, { decision: 'allow' }> & { scope: HostScope }

const ANSWERED = 'This request was already answered or expired'

async function apply(task: Task, request: ChangeRequest, answer: AllowAnswer, entry: string | null) {
  const { change } = request
  switch (change.kind) {
    case 'allow_host':
      if (answer.scope === 'all') {
        await allowForEveryAgent(entry ?? hostEntry(change))
      } else {
        await allowTaskHost(task, entry ?? hostEntry(change))
      }
      return
    case 'mcp_server':
      await setTaskAccess(task, { kind: 'mcp', id: (await mcpItem(task, change.server)).id, enabled: true })
      return
    case 'api_key':
      await placeKeyRequest(task, change, answer.value)
      return
    case 'shared_tool':
      await publishSharedTool(task, request, change)
      return
    case 'command':
      await applyCommand(task, change.line)
      return
    case 'desk': {
      const current = await getDesk(task.id)
      const revision = current.desk?.revision ?? current.unreadable?.revision ?? null
      await saveDesk(task.id, { definition: change.desk, revision })
      return
    }
  }
}

/** The key the user pasted on Allow, which only a connection request takes. */
function pastedKey(request: ChangeRequest, answer: AnswerChangeInput): string | undefined {
  const value = answer.decision === 'allow' ? answer.value : undefined
  if (value !== undefined && request.change.kind !== 'api_key') {
    throw new HttpError(400, 'Only a connection request takes a key')
  }
  if (value !== undefined && widensKey(request.change)) {
    throw new HttpError(400, 'Sending a key to more hosts keeps its value; Allow it without one')
  }
  return value
}

/**
 * Claims the request for an allow, applies its change, then settles it allowed. The claim comes
 * first in SQL, so another answer, another server process or the expiry sweep finds it taken;
 * a change that fails to apply puts the request back to pending.
 */
async function allowChange(task: Task, request: ChangeRequest, answer: AllowAnswer, entry: string | null) {
  const scope = request.change.kind === 'allow_host' ? answer.scope : null
  if ((await changeRequests.claim(request.id, now(), scope, entry)) === undefined) {
    throw new HttpError(409, ANSWERED)
  }
  try {
    await apply(task, request, answer, entry)
  } catch (e) {
    await changeRequests.release(request.id)
    throw e
  }
  return changeRequests.finish(request.id)
}

/**
 * The user's answer to a change request; only the user answers, never the EA or an agent. One
 * answer settles it: an allow claims it before it applies, a deny settles it in one statement.
 */
export async function answerChangeRequest(task: Task, id: string, answer: AnswerChangeInput): Promise<ChangeRequest> {
  refuseDelegates('answer change requests')
  const request = await changeRequests.get(id)
  if (request?.task_id !== task.id) {
    throw new HttpError(404, 'No change request with that id for this agent')
  }
  if (request.state !== 'pending' || Date.parse(request.expires_at) <= Date.now()) {
    throw new HttpError(409, ANSWERED)
  }
  const value = pastedKey(request, answer)
  const entry = allowedEntry(request, answer)
  const settled =
    answer.decision === 'allow'
      ? await allowChange(task, request, { decision: 'allow', scope: answer.scope ?? 'agent', value }, entry)
      : await changeRequests.settle(id, 'denied')
  if (settled === undefined) {
    throw new HttpError(409, ANSWERED)
  }
  noteUserPart(task.id)
  const answered = { ...settled, existing: request.existing }
  await closeRequest(answered, answer.decision === 'allow' ? 'allowed' : 'denied', value !== undefined, entry)
  return settled
}

const REFUSED_REASON = 'The sandbox refused this host, and the user chose Allow host on the transcript line.'

/**
 * The user's Allow host on a refused host's transcript line: files the host request and
 * answers it with the user's Allow, the path an agent's request takes. Never the EA or an agent.
 */
export async function allowRefusedHost(task: Task, input: AllowRefusedHostInput): Promise<ChangeRequest> {
  refuseDelegates("allow a host an agent's sandbox refused")
  if ((await refusedHostLines.find(task.id, input.host)) === undefined) {
    throw new HttpError(404, `The sandbox of this agent has not refused ${input.host}`)
  }
  const asked = fileChangeInput.parse({ change: { kind: 'allow_host', host: input.host }, reason: REFUSED_REASON })
  const filed = await fileChangeRequest(task, asked, false)
  if (filed.outcome === 'already') {
    throw new HttpError(409, filed.text.replace(/^You can/, 'The agent can'))
  }
  return answerChangeRequest(task, filed.request.id, { decision: 'allow', scope: input.scope ?? 'agent' })
}

/** Expires every request that waited past its time, telling each agent. */
export async function expireChangeRequests(): Promise<void> {
  for (const request of await changeRequests.expireDue(new Date().toISOString())) {
    await closeRequest(request, 'expired')
    const what = describeChange(request.change, request.existing)
    await recordAck({
      task_id: request.task_id,
      reason: 'timed_out',
      outcome: 'expired',
      ask_key: `change:${request.id}`,
      what,
    })
  }
}

/** Expires unanswered requests once a minute, after they waited a day. */
export function startRequestExpiry(): void {
  setInterval(() => {
    inBackground('change requests', expireChangeRequests)
  }, EXPIRY_SWEEP_MS).unref()
}
