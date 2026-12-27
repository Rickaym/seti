import {
  projectAcp,
  projectClaude,
  projectCodex,
  type AcpRecord,
  type ClaudeMessage,
  type CodexMessage,
  type JournalEntry,
  type MessageBody,
  type MessageRow,
  type RuntimeEvent,
  type StoredRuntime,
  type TaskStatus,
} from '@seti/shared'
import { trackTurnEnds } from './analytics/work.js'
import { audit } from './audit.js'
import { followAudited } from './audited-calls.js'
import { closingLine } from './closing-line.js'
import { withSpend } from './codex-spend.js'
import { auditBlockedKey } from './connection-egress.js'
import { linkCreatedPrs } from './created-prs.js'
import { messages, tasks } from './db.js'
import { followCallGrants, forgetCallGrants } from './egress-grants.js'
import { withGeminiCost } from './gemini-spend.js'
import { answerMailDeliver } from './gmail/delivery.js'
import { forgetGmailReads, noteGmailReads } from './gmail/reads.js'
import { forgetLimitSignals, noteLimitSignals } from './limit-signals.js'
import { settleLimitEnd, turnStarted } from './limit-wait.js'
import { reportMemoryEvent } from './memory-scope.js'
import { serveNode } from './node-link.js'
import { answerOutputScrub, knownValueRedactor } from './output-scrub-task.js'
import { outwardCalls } from './outward.js'
import { storeOrOwe } from './owed-entries.js'
import type { Alongside } from './pg.js'
import { openPrompt } from './prompt-open.js'
import { markQueued } from './queued-prompts.js'
import { noteRefusedHost } from './refused-hosts.js'
import { countComparedHit } from './rule-hits.js'
import { followRuleNotes, forgetRuleNotes } from './rule-notes.js'
import { sessionTotal, withTurnCost } from './runtimes/claude/cost.js'
import { secretAnswers } from './secret-asks.js'
import { sessionLost } from './session-lost.js'
import { isRunning, mirrorSession } from './session-mirror.js'
import { processStarted, recordStart, settleRewind, setupAnswers } from './session-setup.js'
import { unstored } from './session-start.js'
import { forgetSessionTools } from './session-tools.js'
import { countShadow } from './shadow-counts.js'
import { learnSlackNames } from './slack/learn.js'
import { noteSlackUploads } from './slack/uploads.js'
import { recordSources } from './sources/record.js'
import { auditedCalls } from './store/audited-calls.js'
import { addTurnCost, recordTurnCost } from './store/cost.js'
import { egressDays } from './store/egress-days.js'
import { hadRunningSubtask } from './subtask-cache.js'
import { publishFolded, publishSubtasks } from './subtask-prs.js'
import { publish } from './task-events.js'
import { forgetTaskValues } from './task-secret-values.js'
import { followSentThreads } from './threads/follow.js'
import { forgetToolCalls, noteCallRow, trackToolCalls } from './tool-calls.js'
import { turnAsks } from './turn-asking.js'
import { auditRefusal, turnAnswers } from './turn-asks.js'
import { recordTurnOrigin } from './turn-origin.js'
import { learnWhatsappChats } from './whatsapp/learn.js'

/**
 * Called once the task stops working, with the status it ended in. A turn that a new message cut
 * short, or that Claude Code follows with a turn of its own for queued messages, does not count.
 */
type TurnEndListener = (taskId: string, status: TaskStatus) => void | Promise<void>

const turnEndListeners: TurnEndListener[] = []

/** @public */
export function onTurnEnd(listener: TurnEndListener): void {
  turnEndListeners.push(listener)
}

/** The first prompt each task's open session sent, as its node reported it. */
const sessionSince = new Map<string, number>()

/** First message of the task's open session, which may still run subagents it started. */
export const openQuerySince = (taskId: string): number | null => sessionSince.get(taskId) ?? null

export async function appendMessage(
  taskId: string,
  body: MessageBody,
  outward: string[] = [],
  alongside?: Alongside,
): Promise<MessageRow> {
  const row = await messages.insert(taskId, body, outward, alongside)
  publish(taskId, { type: 'message', row })
  await publishFolded(taskId, openQuerySince(taskId))
  return row
}

async function setStatus(taskId: string, status: TaskStatus): Promise<void> {
  await tasks.setStatus(taskId, status, null)
  publish(taskId, { type: 'status', status })
}

/** The message with what its turn cost, where it ends a turn that reports the session's total. */
async function withCost(taskId: string, m: ClaudeMessage): Promise<ClaudeMessage> {
  const total = sessionTotal(m)
  const cost = total === null ? null : await recordTurnCost(taskId, total.sessionId, total.usd)
  return cost === null ? m : withTurnCost(m, cost)
}

async function record(taskId: string, raw: MessageBody, rawEvents: readonly RuntimeEvent[]): Promise<void> {
  const redact = await knownValueRedactor(taskId)
  const body = { ...raw, payload: redact(raw.payload) } as MessageBody
  const events = redact(rawEvents)
  const outward = outwardCalls(events)
  noteLimitSignals(taskId, body)
  trackToolCalls(taskId, events)
  trackTurnEnds(body, events)
  followCallGrants(taskId, events)
  followRuleNotes(taskId, events)
  const row = await appendMessage(taskId, body, outward)
  noteCallRow(taskId, events, row.id)
  await followAudited(taskId, events, row.id)
  await audit.outwardCalls(taskId, events, outward)
  await audit.classifierDenial(taskId, events)
  if (outward.length > 0) {
    await tasks.addOutward(taskId, outward.length)
  }
  await linkCreatedPrs(taskId, events, openQuerySince(taskId))
  await followSentThreads(taskId, events)
  noteSlackUploads(taskId, events)
  noteGmailReads(taskId, events)
  await learnSlackNames(taskId, events)
  await learnWhatsappChats(taskId, events)
  await recordSources(taskId, row)
}

/** Stores a message of the session, unless Seti does not keep it, and notes a session's start. */
async function storeMessage(taskId: string, m: ClaudeMessage): Promise<void> {
  if (await unstored(taskId, m)) {
    return
  }
  const events = projectClaude(m)
  await record(taskId, { kind: 'sdk', payload: await withCost(taskId, m) }, events)
  await recordStart(taskId, events)
}

/** Stores a message of a Codex session, with what its turn spent where it ends one. */
async function storeCodexMessage(taskId: string, raw: CodexMessage): Promise<void> {
  const m = await withSpend(taskId, raw, projectCodex(raw))
  const events = projectCodex(m)
  await addTurnCost(taskId, m.spent?.usd ?? 0)
  await record(taskId, { kind: 'sdk', runtime: 'codex', payload: m }, events)
  await recordStart(taskId, events)
}

/** Stores a message of a Gemini session, with the estimated cost of a turn it ends. */
async function storeGeminiMessage(taskId: string, raw: AcpRecord): Promise<void> {
  const m = await withGeminiCost(taskId, raw)
  const events = projectAcp(m)
  await addTurnCost(taskId, m.seti === 'ended' ? (m.usd ?? 0) : 0)
  await record(taskId, { kind: 'sdk', runtime: 'gemini', payload: m }, events)
  await recordStart(taskId, events)
}

/** Stores a runtime's message as its adapter wrote it. */
async function storeRuntimeMessage(taskId: string, runtime: StoredRuntime, payload: unknown): Promise<void> {
  switch (runtime) {
    case 'codex':
      return storeCodexMessage(taskId, payload as CodexMessage)
    case 'gemini':
      return storeGeminiMessage(taskId, payload as AcpRecord)
    case 'claude':
      return storeMessage(taskId, payload as ClaudeMessage)
  }
}

/** Records how the task stopped working and tells the turn-end listeners. */
export async function reportTurnEnd(taskId: string, status: TaskStatus, lastError: string | null): Promise<void> {
  forgetRuleNotes(taskId)
  await recordTurnOrigin(taskId)
  await tasks.endTurn(taskId, {
    status,
    last_error: status === 'error' ? lastError : null,
    asking: await turnAsks(taskId, status),
    closing_line: await closingLine(taskId),
  })
  publish(taskId, { type: 'status', status })
  for (const listener of turnEndListeners) {
    await listener(taskId, status)
  }
}

/** Forgets the ended session, and shows its subtasks again if one was still running. */
async function sessionClosed(taskId: string, since: number | null): Promise<void> {
  sessionSince.delete(taskId)
  forgetToolCalls(taskId)
  await auditedCalls.lose(taskId)
  forgetCallGrants(taskId)
  forgetRuleNotes(taskId)
  forgetSessionTools(taskId)
  forgetGmailReads(taskId)
  forgetTaskValues(taskId)
  if (since !== null && (await hadRunningSubtask(taskId, since))) {
    await publishSubtasks(taskId, openQuerySince(taskId))
  }
}

/** Whether the agent still shows as working though no turn of it runs. */
const showsEndedTurn = async (taskId: string): Promise<boolean> =>
  !isRunning(taskId) && (await tasks.get(taskId))?.status === 'running'

type EntryOf<T extends JournalEntry['type']> = Extract<JournalEntry, { type: T }>
type Ingest = { [T in JournalEntry['type']]: (taskId: string, entry: EntryOf<T>) => unknown }

/** What the control plane does with each entry a node reports. */
const ingest: Ingest = {
  // The runtime adapter of the session wrote the payload.
  message: async (taskId, { runtime, payload }) => storeRuntimeMessage(taskId, runtime, payload),
  'turn.started': async (taskId) => {
    forgetLimitSignals(taskId)
    await turnStarted(taskId)
    await setStatus(taskId, 'running')
  },
  'turn.ended': async (taskId, ended) =>
    storeOrOwe(
      taskId,
      "the turn's end",
      async () => {
        const { status, error } = await settleLimitEnd(taskId, ended)
        await reportTurnEnd(taskId, status, error)
      },
      async () => showsEndedTurn(taskId),
    ),
  note: async (taskId, { error }) => appendMessage(taskId, { kind: 'seti', payload: { error } }),
  'queued.settled': async (taskId, { promptId, state }) =>
    storeOrOwe(taskId, `queued message ${String(promptId)}`, async () => markQueued(taskId, promptId, state)),
  'session.opened': (taskId) => sessionSince.delete(taskId),
  'session.started': (taskId, { warm }) => {
    processStarted(taskId, warm)
  },
  'guard.refused': async (taskId, { command, reason }) => auditRefusal(taskId, command, reason),
  'egress.blocked': async (taskId, { host, names }) => auditBlockedKey(taskId, host, names),
  'egress.refused': async (taskId, refused) => noteRefusedHost(taskId, refused, appendMessage),
  'egress.reached': async (taskId, { counts }) => egressDays.add(taskId, counts),
  'memory.event': (taskId, { report }) => {
    reportMemoryEvent(taskId, report)
  },
  'policy.compared': (_taskId, { count }) => {
    countShadow(count)
    countComparedHit(count)
  },
  'rewind.settled': async (_taskId, { id, state, reason }) => settleRewind(id, state, reason),
  'session.since': (taskId, { promptId }) => sessionSince.set(taskId, promptId),
  'session.closed': async (taskId, { since }) => sessionClosed(taskId, since),
  'session.state': (taskId, { open, background }) => {
    publish(taskId, { type: 'session', session: { open, background } })
  },
  'session.changed': (taskId, state) => {
    mirrorSession(taskId, state)
  },
}

async function journal<T extends JournalEntry['type']>(taskId: string, entry: EntryOf<T>): Promise<void> {
  const take = ingest[entry.type] as (taskId: string, entry: EntryOf<T>) => unknown
  await take(taskId, entry)
}

serveNode({
  journal,
  answer: {
    'prompt.open': async (taskId, ask) => openPrompt(taskId, ask, appendMessage),
    'session.lost': async (taskId, ask) => sessionLost(taskId, ask, appendMessage),
    'output.scrub': answerOutputScrub,
    'mail.deliver': answerMailDeliver,
    ...setupAnswers,
    ...turnAnswers,
    ...secretAnswers,
  },
})
