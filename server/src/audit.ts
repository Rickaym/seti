import {
  modActor,
  idsIn,
  readableSlack,
  slackPlace,
  slackSendTarget,
  type AuditActor,
  type AuditDetail,
  type AuditEvent,
  type AuditKind,
  type AuditSubjectType,
  type ModAuditKind,
  type RuntimeEvent,
  type ToolCall,
} from '@seti/shared'
import { anonymousRequest, currentRequestSource } from './access.js'
import type { SendOutcome } from './agent-session.js'
import { trackAudited } from './analytics/audited.js'
import { AUDIT_RETENTION_DAYS } from './config.js'
import { now, tasks, transaction, type Db } from './db.js'
import { errorText } from './error-text.js'
import { outwardRecord } from './outward-detail.js'
import { scrubDetail, scrubSummary } from './scrub.js'
import { auditEvents, type NewAuditEvent } from './store/audit.js'
import { slackNames } from './store/slack-names.js'
import { openCommand } from './tool-calls.js'
import { recordDecision } from './usage/decisions.js'

interface AuditInput {
  actor: AuditActor
  kind: AuditKind | ModAuditKind
  subject_type: AuditSubjectType
  subject_id?: string | null
  summary: string
  detail?: AuditDetail
  /** Detail text fields kept whole, line breaks and all, rather than cut to one short line. */
  long?: readonly string[]
}

const DAY_MS = 24 * 60 * 60 * 1000

/**
 * User actions through Access name their identity, passkey sessions their passkey; EA ones and
 * requests with no credential say so. What an agent did with its seti tools is the agent's, and
 * what a mod did through the mod API is the mod's.
 */
function actorOf(input: AuditInput): { actor: AuditEvent['actor']; detail: AuditDetail } {
  const detail = input.detail ?? {}
  const source = input.actor === 'user' ? currentRequestSource() : null
  switch (source?.via) {
    case undefined:
      return input.actor === 'user' && anonymousRequest()
        ? { actor: input.actor, detail: { ...detail, via: 'anonymous' } }
        : { actor: input.actor, detail }
    case 'local':
      return { actor: input.actor, detail }
    case 'ea':
      return { actor: input.actor, detail: { ...detail, via: 'ea' } }
    case 'public':
      return { actor: input.actor, detail: { ...detail, via: 'public', access_identity: source.identity } }
    case 'session':
      return { actor: input.actor, detail: { ...detail, via: 'passkey', passkey: source.passkey } }
    case 'device':
      return { actor: input.actor, detail: { ...detail, via: 'device', device: source.name } }
    case 'agent':
      return { actor: 'agent', detail: { ...detail, via: 'seti_tools', agent_id: source.taskId, agent: source.title } }
    case 'mod':
      return { actor: modActor(source.modId), detail: { ...detail, via: 'mod', mod: source.modId } }
  }
}

/** The event as it is stored: scrubbed, with who acted and when. */
function stored(input: AuditInput): NewAuditEvent {
  const { actor, detail } = actorOf(input)
  return {
    at: now(),
    actor,
    kind: input.kind,
    subject_type: input.subject_type,
    subject_id: input.subject_id ?? null,
    summary: scrubSummary(input.summary),
    detail: scrubDetail(detail, input.long),
  }
}

/** Stores one scrubbed event; failures go to stderr and never reach the caller. */
async function record(input: AuditInput): Promise<void> {
  const event = stored(input)
  try {
    await auditEvents.insert(event)
  } catch (e) {
    process.stderr.write(`audit: could not record ${input.kind}: ${errorText(e)}\n`)
    return
  }
  trackAudited(event.kind, event.actor)
  await recordDecision(event).catch((e: unknown) => {
    process.stderr.write(`usage: could not count ${input.kind}: ${errorText(e)}\n`)
  })
}

/**
 * Runs a write and records the event it yields in one transaction, so no reader and no crash
 * finds one without the other. When that fails the write runs alone, and stderr says so.
 */
async function recordWith<T>(write: (tx: Db) => Promise<T>, eventOf: (result: T) => AuditInput | null): Promise<T> {
  const kept: { event: NewAuditEvent | null } = { event: null }
  try {
    const result = await auditEvents.insertWith(write, (written) => {
      const input = eventOf(written)
      kept.event = input === null ? null : stored(input)
      return kept.event
    })
    if (kept.event !== null) {
      trackAudited(kept.event.kind, kept.event.actor)
    }
    return result
  } catch (e) {
    process.stderr.write(`audit: could not record a change with its event: ${errorText(e)}\n`)
    return transaction(write)
  }
}

async function prune(at: Date = new Date(), days: number = AUDIT_RETENTION_DAYS): Promise<void> {
  try {
    await auditEvents.prune(new Date(at.getTime() - days * DAY_MS).toISOString())
  } catch (e) {
    process.stderr.write(`audit: could not prune: ${errorText(e)}\n`)
  }
}

/** Writes the chain head to the journal, which agents cannot rewrite, and flags a broken chain. */
async function checkChain(): Promise<void> {
  try {
    const status = await auditEvents.verify()
    process.stdout.write(`audit: chain head #${String(status.head_id)} ${status.head_hash}\n`)
    if (!status.ok) {
      process.stderr.write(`audit: chain broken at #${String(status.broken_at)}: ${status.problem ?? ''}\n`)
    }
  } catch (e) {
    process.stderr.write(`audit: could not verify the chain: ${errorText(e)}\n`)
  }
}

async function daily(): Promise<void> {
  await prune()
  await checkChain()
}

function startRetention(): void {
  void daily()
  setInterval(() => void daily(), DAY_MS).unref()
}

/** A Slack send's summary with the channel, person and mentions by name; the detail keeps ids. */
async function withSlackName(call: ToolCall, summary: string): Promise<string> {
  const target = slackSendTarget(call.name, call.input)
  if (target === null) {
    return summary
  }
  const names = await slackNames.of([target, ...idsIn(summary)])
  const place = slackPlace(target, names)
  const where = /^[UW]/.test(target) || (target.startsWith('D') && names.has(target)) ? `DM to ${place}` : place
  return readableSlack(summary.replace(target, where), names, false)
}

/** Records the tool calls among a message's events that the runner flagged as outward. */
async function outwardCalls(
  taskId: string,
  events: readonly RuntimeEvent[],
  outwardIds: readonly string[],
): Promise<void> {
  const calls = events.flatMap((event) =>
    event.type === 'tool.started' && outwardIds.includes(event.call.callId) ? [event.call] : [],
  )
  if (calls.length === 0) {
    return
  }
  const title = (await tasks.get(taskId))?.title
  for (const call of calls) {
    const sent = outwardRecord(call)
    await record({
      actor: 'agent',
      kind: 'agent.outward',
      subject_type: 'task',
      subject_id: taskId,
      summary: await withSlackName(call, sent.summary),
      detail: { tool: call.name, tool_use_id: call.callId, ...(title === undefined ? {} : { title }), ...sent.detail },
      long: ['text', 'input'],
    })
  }
}

/** Records a call auto mode's classifier turned down, which reaches no permission request. */
async function classifierDenial(taskId: string, events: readonly RuntimeEvent[]): Promise<void> {
  for (const denial of events) {
    if (denial.type === 'policy.denied' && denial.classifier === true) {
      await recordDenial(taskId, denial)
    }
  }
}

async function recordDenial(taskId: string, denial: Extract<RuntimeEvent, { type: 'policy.denied' }>): Promise<void> {
  const command = openCommand(taskId, denial.callId)
  const call = command === null ? denial.tool : `${denial.tool}: ${command}`
  const title = (await tasks.get(taskId))?.title ?? taskId
  await record({
    actor: 'system',
    kind: 'task.permission_denied',
    subject_type: 'task',
    subject_id: taskId,
    summary: `Auto mode turned down ${call} in task "${title}"`,
    detail: {
      title,
      tool: denial.tool,
      tool_use_id: denial.callId,
      ...(command === null ? {} : { command }),
      reason: denial.reason ?? null,
      classifier: true,
    },
  })
}

export const audit = { record, recordWith, prune, checkChain, startRetention, outwardCalls, classifierDenial }

const TASK_VERBS = {
  'task.message_sent': 'Sent a message to',
  'task.queued_message_removed': 'Took back a queued message from',
  'task.stopped': 'Stopped',
  'task.subtask_stopped': 'Stopped a subagent of',
  'task.process_stopped': 'Stopped a process of',
  'task.session_ended': 'Stopped all background work of',
  'task.session_restarted': 'Restarted the session of',
  'task.runtime_changed': 'Changed the runtime of',
  'task.deleted': 'Deleted',
} as const satisfies Partial<Record<AuditKind, string>>

export async function auditTask(
  kind: keyof typeof TASK_VERBS,
  task: { id: string; title: string },
  detail: AuditDetail = {},
): Promise<void> {
  await record({
    actor: 'user',
    kind,
    subject_type: 'task',
    subject_id: task.id,
    summary: `${TASK_VERBS[kind]} task "${task.title}"`,
    detail: { title: task.title, ...detail },
  })
}

const SENT_SUMMARY = {
  queued: (title: string) => `Queued a message for the running turn of task "${title}"`,
  interrupted: (title: string) => `Interrupted the agent with a message to task "${title}"`,
  held: (title: string) => `Sent a message to task "${title}", held until there is room to start it`,
} as const

/**
 * Records a message the user sent, and whether it was queued for or stopped the running turn, or
 * waits for disk space or memory.
 */
export async function auditMessage(
  task: { id: string; title: string },
  prompt: string,
  outcome: SendOutcome | 'held',
  extra: AuditDetail = {},
): Promise<void> {
  if (outcome === 'started') {
    await auditTask('task.message_sent', task, { prompt, ...extra })
    return
  }
  await record({
    actor: 'user',
    kind: 'task.message_sent',
    subject_type: 'task',
    subject_id: task.id,
    summary: SENT_SUMMARY[outcome](task.title),
    detail: { title: task.title, prompt, ...extra, [outcome]: true },
  })
}

const PR_PARTS = /github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)/

function prFields(url: string): { label: string; detail: AuditDetail } {
  const [, slug, number] = PR_PARTS.exec(url) ?? []
  return { label: slug === undefined || number === undefined ? url : `${slug}#${number}`, detail: { url } }
}

export interface PrLinkChange {
  actor: AuditActor
  taskId: string
  url: string
  linked: boolean
  /** How Seti found a PR it linked on its own. */
  found?: string
  /** Why Seti unlinked a PR on its own. */
  reason?: string
  /** Seti unlinked it because it merged. */
  merged?: boolean
}

type PrLinkListener = (change: PrLinkChange) => void

const prLinkListeners: PrLinkListener[] = []

/** Hears each PR link and unlink as Seti records it, such as for mods' task events. */
export function onPrLinkChange(listener: PrLinkListener): void {
  prLinkListeners.push(listener)
}

export async function auditPrLink(change: PrLinkChange): Promise<void> {
  const { actor, taskId, url, linked, found, reason } = change
  const pr = prFields(url)
  const why = found ?? reason
  const suffix = why === undefined ? '' : ` (${why})`
  await record({
    actor,
    kind: linked ? 'task.pr_linked' : 'task.pr_unlinked',
    subject_type: 'task',
    subject_id: taskId,
    summary: `${linked ? 'Linked' : 'Unlinked'} PR ${pr.label}${suffix}`,
    detail: { ...pr.detail, ...(found === undefined ? {} : { found }), ...(reason === undefined ? {} : { reason }) },
  })
  for (const listener of prLinkListeners) {
    listener(change)
  }
}

/** A PR linked to or unlinked from one subagent of a task; the task keeps its own link. */
export async function auditSubtaskPrLink(
  change: Omit<PrLinkChange, 'found'> & { subtask: { tool_use_id: string; description: string } },
): Promise<void> {
  const { actor, taskId, url, linked, subtask } = change
  const pr = prFields(url)
  await record({
    actor,
    kind: linked ? 'task.subtask_pr_linked' : 'task.subtask_pr_unlinked',
    subject_type: 'task',
    subject_id: taskId,
    summary: `${linked ? 'Linked' : 'Unlinked'} PR ${pr.label} ${linked ? 'to' : 'from'} subagent "${subtask.description}"`,
    detail: { ...pr.detail, subtask: subtask.description, tool_use_id: subtask.tool_use_id },
  })
}
