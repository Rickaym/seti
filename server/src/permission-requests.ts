import { randomUUID } from 'node:crypto'
import type { CanUseTool, PermissionMode, PermissionResult, PermissionUpdate } from '@anthropic-ai/claude-agent-sdk'
import {
  REQUEST_REASONS,
  type NodeAsk,
  type PermissionCaution,
  type PermissionRequest,
  type PermissionRequestKind,
  type RequestPlain,
} from '@seti/shared'
import { trackPermissionAsked, trackPermissionSettled } from './analytics/requests.js'
import { askRuleOf } from './ask-rule-held.js'
import { auditedCall } from './audit-rule.js'
import { answerAway, awayNow } from './away-answers.js'
import { flowAllow } from './away-flow-gate.js'
import { permissionModeOf } from './bypass-mode.js'
import { takeAllowedCall } from './call-allowed.js'
import { tasks } from './db.js'
import { editedDenial, type EditedValues } from './edit-notes.js'
import { signInNeeded } from './mcp-sign-in-needed.js'
import { signInServer } from './mcp-stand-in.js'
import { narrowOffer } from './narrow-rule.js'
import { askBeingAnswered } from './node-link.js'
import { isEditable } from './permission-edits.js'
import { callHash, takeGrant } from './permission-grants.js'
import { alwaysRules } from './permission-policy.js'
import { plainCliSend, senderOf, type Sender } from './policy/plain-cli-send.js'
import { ASK_TOOL, askQuestions } from './questions.js'
import { whileRecording } from './recording-requests.js'
import { plainCall } from './request-plain-call.js'
import { plainWords, refreshPlain, writesUnsaid } from './request-plain.js'
import { addRequestPrs, shellCommand, type PrSource } from './request-prs.js'
import { describe, inputText, reasonOf, summarize } from './request-text.js'
import { stoppingForRestart } from './restart-state.js'
import { adapterFor, DEFAULT_RUNTIME } from './runtimes/registry.js'
import { permissionRequests, timeoutSettings } from './store/permissions.js'
import { refreshBlocked } from './task-blocked.js'
import { publish } from './task-events.js'

/** Sets the task's reason line from its pending requests and tells its views about the request. */
export async function announce(request: PermissionRequest): Promise<void> {
  publish(request.task_id, { type: 'permission', request, blocked: await refreshBlocked(request.task_id) })
}

/** The user's answer, and what the agent is told beside the call's result when they edited it. */
interface Answer {
  result: PermissionResult
  note?: string
  /** An Audit rule let the call run, not the user. */
  audited?: true
}

/** Answers waiting for the user, by request id; each resolves the agent's tool call. */
const waiting = new Map<string, (answer: Answer) => void>()

/** Whether a running session still waits on the request. */
export const waitsFor = (requestId: string) => waiting.has(requestId)

/** Hands the agent the user's answer, and any note of their edits; false when no session waits. */
export async function resolveRequest(request: PermissionRequest, result: PermissionResult, note?: string) {
  const resolve = waiting.get(request.id)
  waiting.delete(request.id)
  await announce(request)
  resolve?.(note === undefined ? { result } : { result, note })
  return resolve !== undefined
}

const DROPPED: Answer = { result: { behavior: 'deny', message: 'The request was dropped.', interrupt: true } }

/**
 * Waits for the user's answer to the request, from before it is recorded so no answer comes too
 * early; a turn cut short or a closed session drops the request. A turn Seti's own stop cuts off
 * leaves it pending, so the user's answer still reaches the agent after the start.
 */
async function answerOf(id: string, signals: readonly AbortSignal[]): Promise<Answer> {
  const signal = AbortSignal.any([...signals])
  return new Promise((resolve) => {
    const drop = () => {
      if (!waiting.delete(id)) {
        return
      }
      if (stoppingForRestart()) {
        resolve(DROPPED)
        return
      }
      dropRequest(id)
        .catch((e: unknown) => {
          process.stderr.write(`permissions: could not drop request ${id}: ${String(e)}\n`)
        })
        .finally(() => {
          resolve(DROPPED)
        })
    }
    waiting.set(id, (answer) => {
      signal.removeEventListener('abort', drop)
      resolve(answer)
    })
    if (signal.aborted) {
      drop()
    } else {
      signal.addEventListener('abort', drop, { once: true })
    }
  })
}

/** Closes a pending request nobody waits on any more, without a word to the agent. */
export async function dropRequest(id: string): Promise<void> {
  const settled = await permissionRequests.settle(id, 'cancelled', null)
  if (settled !== undefined) {
    trackPermissionSettled(settled)
    await announce(settled)
  }
}

/** A plan the user approved leaves plan mode for the agent's mode, bypass while its Bypass lasts. */
const planDone = (mode: PermissionMode): PermissionUpdate[] => [{ type: 'setMode', mode, destination: 'session' }]

/** What the agent gets for an allowed call; an approved plan goes on in `mode`. */
export const allowed = (
  request: Pick<PermissionRequest, 'tool_name'>,
  input: Record<string, unknown>,
  mode: PermissionMode,
  always = false,
) =>
  ({
    behavior: 'allow',
    updatedInput: input,
    ...(request.tool_name === 'ExitPlanMode' ? { updatedPermissions: planDone(mode) } : {}),
    ...(always ? { decisionClassification: 'user_permanent' } : {}),
  }) satisfies PermissionResult

/** What the agent gets for a denied call, with the user's words and edits when they gave any. */
export const denied = (message: string | null, edited: EditedValues = {}): PermissionResult => {
  if (Object.keys(edited).length > 0) {
    return { behavior: 'deny', message: editedDenial(edited, message) }
  }
  return {
    behavior: 'deny',
    message:
      message === null || message === ''
        ? 'The user denied this tool call. Do not retry it; ask the user how to go on if you need it.'
        : `The user denied this tool call and said: ${message}`,
  }
}

/** The input of each waiting call, which an allow hands back to Claude Code unchanged. */
const inputs = new Map<string, Record<string, unknown>>()

export const waitingInput = (requestId: string): Record<string, unknown> => inputs.get(requestId) ?? {}

/** A call Seti asks the user about, why, and the rules Always allow would add. */
interface Ask {
  tool: string
  /** The runtime's id of the call, where it gives one. */
  callId?: string | undefined
  input: Record<string, unknown>
  kind: PermissionRequestKind
  reason: string | null
  /** Why the call wants a careful read, where a check of Seti's marked it. */
  caution?: PermissionCaution
  suggestions: string[]
  /** Whether the agent's runtime would run the call with input the user edited. */
  rewrites?: boolean
  /** What the runtime says the call is for, where it says it apart from the input. */
  description?: string
  /** The shell command whose PRs the request shows, and where it runs; else read from a Bash call. */
  shell?: PrSource
  /** Told the request's id once it waits for the user. */
  opened?: (id: string) => void
  /** Seti's own words for a request that is no tool call, such as a write a process sent. */
  plain?: RequestPlain
  /** The user's Ask rule that marks the command as a sender, whose message the request reads. */
  sender?: Sender
  /** Minutes before the request times out, where it waits less than the install's timeout. */
  timeoutMinutes?: number
}

/** How long the request waits: its own timeout, else the install's. */
const timeoutOf = async (ask: Ask) => ask.timeoutMinutes ?? (await timeoutSettings.get()).request_timeout_minutes

/** The call the user allowed after a restart cut it off runs once without a second request. */
async function allowedAlready(taskId: string, ask: Ask, hash: string): Promise<Answer | null> {
  const task = takeGrant(taskId, hash) ? await tasks.get(taskId) : undefined
  return task === undefined
    ? null
    : { result: allowed({ tool_name: ask.tool }, ask.input, await permissionModeOf(task)) }
}

/** Waits again on a request a node's ask recorded before this control plane restarted. */
async function waitAgain(request: PermissionRequest, ask: Ask, signals: readonly AbortSignal[]) {
  inputs.set(request.id, ask.input)
  const answer = answerOf(request.id, signals)
  ask.opened?.(request.id)
  try {
    await announce(request)
    return await answer
  } finally {
    inputs.delete(request.id)
    waiting.delete(request.id)
  }
}

/** Words the call, stores its request and shows it, unless its turn ended meanwhile. */
async function record(taskId: string, id: string, ask: Ask, hash: string): Promise<void> {
  const { plain, caution } = await wordsOf(taskId, ask)
  const offer = await narrowOffer(taskId, ask)
  const request = await permissionRequests.open({
    ...offer,
    id,
    task_id: taskId,
    tool_name: ask.tool,
    call_id: ask.callId ?? null,
    kind: ask.kind,
    summary: await summarize(ask.tool, ask.input),
    description: describe(ask),
    input: inputText(ask.input),
    reason: ask.reason,
    caution,
    suggestions: ask.suggestions,
    editable: ask.kind !== 'repeat' && (ask.rewrites ?? rewritesInput()) && isEditable(ask.tool, ask.input, plain),
    plain,
    input_hash: hash,
    timeout_minutes: await timeoutOf(ask),
  })
  if (waiting.has(id)) {
    ask.opened?.(id)
    trackPermissionAsked(request)
    await announce(request)
    showPrs(request, ask)
  } else if (!stoppingForRestart()) {
    await dropRequest(id)
  }
}

/**
 * Records the call, shows it to the user, and waits for their answer. A node's ask names the
 * request, so the same ask sent again after a restart waits on the request it recorded.
 */
async function askUser(taskId: string, ask: Ask, signals: readonly AbortSignal[]): Promise<Answer> {
  const hash = callHash(ask.tool, ask.input)
  const granted = await allowedAlready(taskId, ask, hash)
  if (granted !== null) {
    return granted
  }
  const asked = askBeingAnswered()
  const known = asked === null ? undefined : await permissionRequests.get(asked)
  if (known?.state === 'pending') {
    return waitAgain(known, ask, signals)
  }
  const away = await awayDenial(taskId, ask, hash)
  if (away !== null) {
    return away
  }
  const id = asked !== null && known === undefined ? asked : randomUUID()
  inputs.set(id, ask.input)
  const answer = answerOf(id, signals)
  try {
    await whileRecording(record(taskId, id, ask, hash))
    return await answer
  } finally {
    inputs.delete(id)
    waiting.delete(id)
  }
}

/**
 * Away answers a call that would wait for the user before any request shows: Hold denies it, and
 * Flow allows once what away-flow.ts proves low-stakes and denies the rest.
 */
async function awayDenial(taskId: string, ask: Ask, hash: string): Promise<Answer | null> {
  const on = await awayNow()
  if (on === null) {
    return null
  }
  const summary = await summarize(ask.tool, ask.input)
  const what = summary === '' ? ask.tool : `${ask.tool}: ${summary}`
  const call = {
    tool: ask.tool,
    input: ask.input,
    kind: ask.kind,
    caution: ask.caution,
    cwd: ask.shell?.cwd ?? undefined,
  }
  const note = await flowAllow(taskId, on, call, what)
  if (note !== null) {
    return { result: { behavior: 'allow', updatedInput: ask.input }, note }
  }
  const text = await answerAway(taskId, on, { outcome: 'denied', key: `permission:${hash}`, what })
  return { result: { behavior: 'deny', message: text } }
}

/** The call in plain words, and its caution: a code-host write without them asks for care too. */
async function wordsOf(taskId: string, ask: Ask) {
  if (ask.plain !== undefined) {
    return { plain: ask.plain, caution: ask.caution ?? null }
  }
  const shell = shellOf(ask)
  if (shell !== undefined && ask.sender !== undefined) {
    const sent = plainCliSend(shell.command, ask.sender)
    if (sent !== null) {
      return { plain: sent, caution: ask.caution ?? null }
    }
  }
  const plain = shell === undefined ? await plainCall(taskId, ask.tool, ask.input) : await plainWords(taskId, shell)
  const unsaid = (plain === null || plain.others > 0) && writesUnsaid(shell)
  return { plain, caution: ask.caution ?? (unsaid ? 'write' : null) }
}

/** The shell command a call runs and where, if it runs one. */
function shellOf(ask: Ask): PrSource | undefined {
  const command = shellCommand(ask.tool, ask.input)
  return ask.shell ?? (command === undefined ? undefined : { command })
}

/** Reads the PRs the call's command names as soon as the request shows, never holding it up. */
function showPrs(request: PermissionRequest, ask: Ask): void {
  const source = request.plain?.reading === undefined ? shellOf(ask) : undefined
  const failed = (e: unknown) => {
    process.stderr.write(`permissions: no PRs for request ${request.id}: ${e instanceof Error ? e.name : 'error'}\n`)
  }
  if (source !== undefined) {
    addRequestPrs(request, source, announce).catch(failed)
    refreshPlain(request, source, announce).catch(failed)
  }
}

/** Whether the agent's runtime runs a call with the input a decision hands back. */
const rewritesInput = () => adapterFor(DEFAULT_RUNTIME).capabilities.gate.rewriteInput

/** The mark of a call an Ask rule of the user's holds, or that names a path outside the agent. */
function cautionOf(held: string | null, blockedPath: string | undefined): { caution?: PermissionCaution } {
  if (held !== null) {
    return { caution: 'ask_rule' }
  }
  return blockedPath === undefined ? {} : { caution: 'folder' }
}

/** Where a call runs, as the agent's hook saw it: its shell's folder, and whether it plans. */
type CallWhere = Pick<NodeAsk<'permission.ask'>, 'cwd' | 'plans'>

/** The request for a call Claude Code asks about, for the rule or reason that holds it. */
async function runtimeAsk(
  taskId: string,
  call: Pick<Ask, 'tool' | 'input'> & { options: Parameters<CanUseTool>[2] },
  shell: PrSource | undefined,
  audited: string | null,
): Promise<Ask> {
  const { tool, input, options } = call
  const heldBy = audited === null ? await askRuleOf(taskId, tool, input, options).catch(() => null) : null
  const held = heldBy?.reason ?? null
  const sender = heldBy === null || heldBy.builtIn || shell === undefined ? null : senderOf(heldBy.rule)
  return {
    tool,
    callId: options.toolUseID,
    input,
    kind: 'tool',
    reason: held ?? audited ?? reasonOf(options, input),
    ...cautionOf(held, options.blockedPath),
    suggestions: held === null && audited === null ? alwaysRules(tool, input, options) : [],
    ...(shell?.cwd === undefined ? {} : { shell }),
    ...(sender === null ? {} : { sender }),
  }
}

/**
 * Decides each tool call Claude Code would ask about: an Audit rule saves it and lets it run, or
 * the user answers a request or a question. `where` is what the agent's hook saw of the call.
 */
export const canUseToolFor =
  (taskId: string, session: AbortSignal) =>
  async (...[tool, input, options, where = {}]: [...Parameters<CanUseTool>, where?: CallWhere]): Promise<Answer> => {
    if (tool === ASK_TOOL) {
      return { result: await askQuestions(taskId, input, options, session) }
    }
    const server = signInServer(tool)
    if (server !== null) {
      return { result: { behavior: 'deny', message: await signInNeeded(taskId, server) } }
    }
    if (options.blockedPath === undefined && takeAllowedCall(taskId, options.toolUseID, input)) {
      return { result: { behavior: 'allow', updatedInput: input } }
    }
    const command = shellCommand(tool, input)
    const { cwd, plans } = where
    const shell = command === undefined ? undefined : { command, ...(cwd === undefined ? {} : { cwd }) }
    const word = await auditedCall(taskId, { ...options, tool, input, id: options.toolUseID, shell, plans })
    if (word?.runs === true) {
      return { result: { behavior: 'allow', updatedInput: input }, audited: true }
    }
    const ask = await runtimeAsk(taskId, { tool, input, options }, shell, word?.reason ?? null)
    return askUser(taskId, ask, [options.signal, session])
  }

/** Asks the user about a shell call a check of Seti's holds for the reason it gives; no rules. */
export const askAboutHeldCall = async (
  taskId: string,
  call: Pick<Ask, 'tool' | 'callId' | 'input' | 'shell'> & { reason: string },
  signals: readonly AbortSignal[],
): Promise<PermissionResult> => (await askUser(taskId, { ...call, kind: 'tool', suggestions: [] }, signals)).result

/** Asks the user about a call the agent repeats with the same result; it offers no rules. */
export const askAboutRepeat = async (
  taskId: string,
  call: { tool: string; input: Record<string, unknown> },
  reason: string,
  signals: readonly AbortSignal[],
): Promise<PermissionResult> =>
  (await askUser(taskId, { ...call, kind: 'repeat', reason, suggestions: [] }, signals)).result

/**
 * Asks the user about a command that pushes outside their organisations; Always adds `PushTo`.
 * When an Ask rule holds it too, the request carries that caution, the stricter of the two.
 */
export const askAboutPush = async (
  taskId: string,
  call: Pick<Ask, 'tool' | 'callId' | 'input' | 'shell'> & {
    reason: string
    owners: readonly string[]
    askRule: boolean
  },
  signals: readonly AbortSignal[],
): Promise<PermissionResult> => {
  const { owners, askRule, ...asked } = call
  const suggestions = [...new Set(owners)].map((owner) => `PushTo(${owner})`)
  const caution = askRule ? 'ask_rule' : 'outward'
  return (await askUser(taskId, { ...asked, kind: 'tool', caution, suggestions }, signals)).result
}

/** Asks the user about an MCP call a review rule holds; no rules, as review asks each time. */
export const askForReview = async (
  taskId: string,
  call: Pick<Ask, 'tool' | 'callId' | 'input'>,
  signals: readonly AbortSignal[],
): Promise<Answer> =>
  askUser(taskId, { ...call, kind: 'review', reason: REQUEST_REASONS.reviewHeld.text, suggestions: [] }, signals)

/** Asks the user about a GitHub write the agent's proxy holds: Allow, Deny, no rule or edit. */
export const askAboutEgressWrite = async (
  taskId: string,
  asked: Pick<
    Ask,
    'tool' | 'input' | 'reason' | 'plain' | 'shell' | 'caution' | 'opened' | 'timeoutMinutes' | 'suggestions'
  >,
  signals: readonly AbortSignal[],
): Promise<PermissionResult> => (await askUser(taskId, { ...asked, kind: 'egress', rewrites: false }, signals)).result

/** What the user answered a request, or that the session dropped it before they did. */
export type UserAnswer =
  | { allow: true; input?: Record<string, unknown>; context?: string }
  | { allow: false; message: string; dropped: boolean }

/**
 * Asks the user about a call of an agent without Claude Code's engine: Allow and Deny only, since
 * a rule Always allow would add does not answer for it, and edits only where Seti itself runs the
 * call (`rewrites`), since a runtime runs a call as it asked.
 */
export async function askCodexUser(
  taskId: string,
  call: Pick<Ask, 'tool' | 'callId' | 'input' | 'reason' | 'caution' | 'opened' | 'shell' | 'description'> & {
    review: boolean
    rewrites?: boolean
  },
  signals: readonly AbortSignal[],
): Promise<UserAnswer> {
  const kind = call.review ? 'review' : 'tool'
  const rewrites = call.rewrites === true
  const ask: Ask = { ...call, kind, suggestions: [], rewrites }
  const { result, note } = await askUser(taskId, ask, signals)
  if (result.behavior === 'allow') {
    if (!rewrites || result.updatedInput === undefined) {
      return { allow: true }
    }
    return { allow: true, input: result.updatedInput, ...(note === undefined ? {} : { context: note }) }
  }
  return { allow: false, message: result.message, dropped: result.interrupt === true }
}

/**
 * Settles a request Seti's rules now decide, unless the user answered it or its session stopped
 * waiting first; the stored state is the one answer the agent gets. `won` runs before the agent
 * gets it. Returns the request, or undefined.
 */
export async function answerByRules(
  id: string,
  answer: UserAnswer,
  won: () => void,
): Promise<PermissionRequest | undefined> {
  if (!waitsFor(id)) {
    return undefined
  }
  const message = answer.allow ? null : answer.message
  const settled = await permissionRequests.settle(id, answer.allow ? 'allowed' : 'denied', message)
  if (settled === undefined) {
    return undefined
  }
  trackPermissionSettled(settled)
  won()
  const result: PermissionResult = answer.allow
    ? { behavior: 'allow', updatedInput: waitingInput(id) }
    : { behavior: 'deny', message: answer.message }
  await resolveRequest(settled, result)
  return settled
}
