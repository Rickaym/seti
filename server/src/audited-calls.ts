import { createHash } from 'node:crypto'
import type { AuditedCall, AuditedState, RequestPlain, RequestPr, RuntimeEvent, Task } from '@seti/shared'
import { audit } from './audit.js'
import { inBackground } from './background.js'
import { pullNow } from './egress-github-facts.js'
import { errorText } from './error-text.js'
import { callHash } from './permission-grants.js'
import { plainCall } from './request-plain-call.js'
import { plainWords } from './request-plain.js'
import { namedPrs, type PrSource } from './request-prs.js'
import { cutMiddle, recordedInput, summarize } from './request-text.js'
import { redactSecrets, scrubValue } from './scrub.js'
import { auditedCalls, type CallWords } from './store/audited-calls.js'
import { permissionRules } from './store/permissions.js'
import { callRow, openCallIds } from './tool-calls.js'

/** The Audit rule that lets a call run, and the agent it is for; null for every agent. */
export interface AuditedBy {
  text: string
  taskId: string | null
}

/** A call an Audit rule lets run, before it does. */
export interface AuditedRun {
  tool: string
  callId: string | null
  input: Record<string, unknown>
  rule: AuditedBy
  /** The shell command it runs and where, whose words and PRs the record shows. */
  shell?: PrSource | undefined
  /** What the record says of a call that is no tool call, such as a write a process sent. */
  words?: CallWords & { summary: string }
  /** What tells a write from another of the same call and request, such as its body's digest. */
  digest?: string
}

/** Saved calls whose message was not stored yet, by agent and call. */
const unplaced = new Set<string>()

const keyOf = (taskId: string, callId: string) => `${taskId}\n${callId}`

const STORED = /^rule:(\d+)$/

/** The Audit rule an evaluator's decision names by its ref; null for any other rule. */
export async function auditRuleOf(taskId: string, ref: string | null): Promise<AuditedBy | null> {
  const id = ref === null ? undefined : STORED.exec(ref)?.[1]
  if (id === undefined) {
    return null
  }
  const rules = [...(await permissionRules.list(null)), ...(await permissionRules.list(taskId))]
  const rule = rules.find((one) => one.id === Number(id) && one.behavior === 'audit')
  return rule === undefined ? null : { text: rule.rule, taskId: rule.task_id }
}

/** Words that hold for good: a request's note states what GitHub said while it waited. */
const lasting = (plain: RequestPlain | null): RequestPlain | null =>
  plain === null ? null : scrubValue({ ...plain, note: null, warn: false, quick: false })

async function wordsOf(task: Task, run: AuditedRun): Promise<CallWords & { summary: string }> {
  if (run.words !== undefined) {
    return { ...run.words, summary: redactSecrets(run.words.summary), plain: lasting(run.words.plain) }
  }
  const { shell } = run
  const [summary, plain, prs] = await Promise.all([
    summarize(run.tool, run.input, cutMiddle),
    shell === undefined ? plainCall(task.id, run.tool, run.input) : plainWords(task.id, shell),
    shell === undefined ? [] : namedPrs(task, shell).catch(() => []),
  ])
  return { summary, plain: lasting(plain), prs, branch: null }
}

/** Places a record whose message was stored while the record itself was being saved. */
async function placeStored(taskId: string, callId: string): Promise<void> {
  const messageId = callRow(taskId, callId)
  if (messageId !== null) {
    unplaced.delete(keyOf(taskId, callId))
    await auditedCalls.place(taskId, callId, messageId)
  }
}

/**
 * Saves a call an Audit rule lets run, before it does, in the list and the audit log. Returns the
 * record's id, or null when it could not be saved, so the call must ask instead.
 */
export async function saveAudited(task: Task, run: AuditedRun): Promise<string | null> {
  try {
    const words = await wordsOf(task, run)
    const callId = run.callId === '' ? null : run.callId
    const messageId = callId === null ? null : callRow(task.id, callId)
    if (callId !== null && messageId === null) {
      unplaced.add(keyOf(task.id, callId))
    }
    const row = {
      ...words,
      task_id: task.id,
      task_title: task.title,
      tool_name: run.tool,
      call_id: callId,
      message_id: messageId,
      input_hash: callHash(run.tool, run.digest === undefined ? run.input : { ...run.input, digest: run.digest }),
      input: recordedInput(run.input),
      rule: run.rule.text,
      rule_task_id: run.rule.taskId,
    }
    const saved = await audit.recordWith(
      async (tx) => auditedCalls.insert(tx, row),
      ({ id, added }) =>
        added
          ? {
              actor: 'system',
              kind: 'task.call_audited',
              subject_type: 'task',
              subject_id: task.id,
              summary: `Let ${run.tool} run for task "${task.title}" by an Audit rule: ${words.summary}`,
              detail: { title: task.title, tool: run.tool, rule: run.rule.text, record: id },
            }
          : null,
    )
    if (callId !== null && messageId === null) {
      await placeStored(task.id, callId)
    }
    return saved.id
  } catch (e) {
    process.stderr.write(`audited calls: could not save a call of task ${task.id}: ${errorText(e)}\n`)
    return null
  }
}

const sameUrl = (a: RequestPr, b: RequestPr) => a.url.toLowerCase() === b.url.toLowerCase()

const joined = (before: readonly RequestPr[], more: readonly RequestPr[]): RequestPr[] => [
  ...before.map((pr) => more.find((one) => sameUrl(one, pr)) ?? pr),
  ...more.filter((pr) => !before.some((one) => sameUrl(one, pr))),
]

/** The record's words with another write of its call: its own line unless its PR was named. */
function withWrite(plain: RequestPlain | null, more: CallWords, named: boolean): RequestPlain | null {
  const other = lasting(more.plain)
  if (plain === null || other === null || named) {
    return plain ?? other
  }
  const seen = new Set(plain.actions.map((action) => action.text))
  return { ...plain, actions: [...plain.actions, ...other.actions.filter((action) => !seen.has(action.text))] }
}

/** The most writes a record remembers by key; a write past them needs another look again. */
const WRITES_KEPT = 200

/**
 * Adds a write to the running record of the command that makes it, which needs another look
 * unless it is one the record holds; false when the command has none.
 */
export async function joinAudited(
  taskId: string,
  callId: string,
  { digest, ...more }: CallWords & { digest: string },
): Promise<boolean> {
  const key = createHash('sha256').update(digest).digest('hex')
  return auditedCalls
    .describe({ taskId, callId }, (call, writes) => {
      const named = more.prs.length > 0 && more.prs.every((pr) => call.prs.some((one) => sameUrl(one, pr)))
      const branch = more.branch ?? call.branch
      const repeats = writes.includes(key)
      return {
        plain: withWrite(call.plain, more, named),
        prs: joined(call.prs, more.prs),
        branch,
        writes: repeats ? writes : [...writes, key].slice(-WRITES_KEPT),
        unseen: !repeats || branch !== call.branch,
      }
    })
    .catch(() => false)
}

/** PRs of one record Seti reads again once its call ended. */
const REREAD_PRS = 5

/** Reads the record's PRs as GitHub has them now, so it says what merged and into which branch. */
async function rereadPrs(id: string): Promise<AuditedCall | undefined> {
  const call = await auditedCalls.get(id)
  if (call === undefined || call.prs.length === 0) {
    return call
  }
  const read = await Promise.all(
    call.prs.slice(0, REREAD_PRS).map(async (pr) => ({ pr, now: await pullNow(pr.repo, pr.number) })),
  )
  const prs = read.map(({ pr, now }) => (now === null ? pr : { ...pr, title: now.title, state: now.state }))
  const bases = new Set(read.flatMap(({ now }) => (now?.state === 'merged' ? [now.base] : [])))
  const [base] = bases
  await auditedCalls.describe({ id }, (current) => {
    const branch = current.branch !== null && base !== undefined ? [...bases].join(', ') : current.branch
    return { plain: current.plain, prs: joined(current.prs, prs), branch, unseen: branch !== current.branch }
  })
  return auditedCalls.get(id)
}

const reread = (id: string) => {
  inBackground('audited calls: could not read a record again', async () => rereadPrs(id))
}

const STATES: Readonly<Record<Extract<RuntimeEvent, { type: 'tool.ended' }>['status'], AuditedState>> = {
  ok: 'done',
  error: 'failed',
  denied: 'stopped',
  cancelled: 'stopped',
}

/** Notes how a saved call ended, by the id its record has. */
export async function endAudited(taskId: string, callId: string, state: AuditedState): Promise<void> {
  unplaced.delete(keyOf(taskId, callId))
  try {
    for (const id of await auditedCalls.endCall(taskId, callId, state)) {
      reread(id)
    }
  } catch (e) {
    process.stderr.write(`audited calls: could not note an end for task ${taskId}: ${errorText(e)}\n`)
  }
}

/**
 * Follows saved calls to their end, and notes the message that holds them; a turn's end leaves
 * only its subagents' calls running.
 */
export async function followAudited(taskId: string, events: readonly RuntimeEvent[], messageId: number): Promise<void> {
  for (const event of events) {
    if (event.type === 'tool.started' && unplaced.delete(keyOf(taskId, event.call.callId))) {
      await auditedCalls.place(taskId, event.call.callId, messageId)
    } else if (event.type === 'tool.ended') {
      await endAudited(taskId, event.callId, STATES[event.status])
    } else if (event.type === 'turn.ended') {
      await auditedCalls.lose(taskId, openCallIds(taskId))
    }
  }
}

/** Ends the record of a write that Seti did not let run after all; nothing for a write with none. */
export async function stopAudited(id: string | null): Promise<void> {
  if (id !== null) {
    await auditedCalls.end(id, 'stopped').catch((e: unknown) => {
      process.stderr.write(`audited calls: could not end record ${id}: ${errorText(e)}\n`)
    })
  }
}

/** How long after a write with no call of its own Seti reads what became of it. */
const LATER_MS = 10_000

/** Ends the record of a write no call reports on, by what GitHub says of its PR a little later. */
export function endLater(id: string, afterMs: number = LATER_MS): void {
  setTimeout(() => {
    inBackground('audited calls: could not end a record', async () => {
      const call = await rereadPrs(id)
      const merged = call !== undefined && call.prs.length > 0 && call.prs.every((pr) => pr.state === 'merged')
      await auditedCalls.end(id, merged ? 'done' : 'unknown')
    })
  }, afterMs).unref()
}
