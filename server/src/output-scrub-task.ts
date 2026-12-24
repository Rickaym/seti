import type { NodeAnswer, NodeAsk, Task } from '@seti/shared'
import { audit } from './audit.js'
import type { BackfillMessage } from './db.js'
import { refuseDelegates } from './ea-guard.js'
import { errorText } from './error-text.js'
import { mapJsonStrings, scrubOutput, scrubOutputJson, type OutputFinding } from './output-scrub.js'
import { STORED_MARK } from './scrub-session.js'
import { sessionState } from './session-mirror.js'
import { taskOutputScrub } from './store/access.js'
import { profileValueMatcher, taskValueMatcher } from './task-secret-values.js'
import type { ValueMatcher } from './value-matcher.js'

/**
 * Whether Seti scrubs the tool output the agent's model reads: the agent's Scrub output switch,
 * off by default. Every path that scrubs model-facing output asks this first.
 */
export const scrubsOutput = async (taskId: string): Promise<boolean> => taskOutputScrub.get(taskId)

/** Turns an agent's Scrub output switch on or off; only the user, never the EA, an agent or a mod. */
export async function setTaskScrubOutput(task: Task, on: boolean): Promise<void> {
  refuseDelegates("turn an agent's Scrub output on or off")
  if ((await taskOutputScrub.get(task.id)) === on) {
    return
  }
  await taskOutputScrub.set(task.id, on)
  await audit.record({
    actor: 'user',
    kind: 'task.access_changed',
    subject_type: 'task',
    subject_id: task.id,
    summary: `Turned Scrub output ${on ? 'on' : 'off'} for task "${task.title}"`,
    detail: { title: task.title, scrub_output: on },
  })
}

/** A worker starts with Scrub output on when the agent that starts it has it on. */
export async function inheritOutputScrub(taskId: string, lead: string | null): Promise<void> {
  if (lead === null || !(await taskOutputScrub.get(lead))) {
    return
  }
  await taskOutputScrub.set(taskId, true)
  await audit.record({
    actor: 'system',
    kind: 'task.access_changed',
    subject_type: 'task',
    subject_id: taskId,
    summary: 'Turned Scrub output on for a worker, as the agent that started it has it on',
    detail: { scrub_output: true, lead },
  })
}

function merged(lists: readonly OutputFinding[][]): OutputFinding[] {
  const counts = new Map<string, number>()
  for (const { kind, count } of lists.flat()) {
    counts.set(kind, (counts.get(kind) ?? 0) + count)
  }
  return [...counts].map(([kind, count]) => ({ kind, count }))
}

/**
 * Answers `output.scrub` for an agent whose session the asking node hosts: the texts scrubbed
 * while the switch is on, else exactly as sent. An agent with no open session is refused.
 */
export async function answerOutputScrub(
  taskId: string,
  { texts }: NodeAsk<'output.scrub'>,
): Promise<NodeAnswer<'output.scrub'>> {
  if (!sessionState(taskId).open) {
    throw new Error('This agent has no session open on this node')
  }
  if (!(await scrubsOutput(taskId))) {
    return { texts, findings: [] }
  }
  const values = await taskValueMatcher(taskId)
  const scrubbed = texts.map((text) => scrubOutput(text, values))
  return { texts: scrubbed.map((each) => each.text), findings: merged(scrubbed.map((each) => each.findings)) }
}

/** A tool result Seti relays to the agent, scrubbed while its switch is on, else untouched. */
export async function scrubRelayedResult(taskId: string, result: unknown): Promise<unknown> {
  if (!(await scrubsOutput(taskId))) {
    return result
  }
  return scrubOutputJson(result, await taskValueMatcher(taskId)).value
}

const hideIn = <T>(values: ValueMatcher, value: T): T =>
  values.empty ? value : (mapJsonStrings(value, (text) => values.hide(text, STORED_MARK)) as T)

/**
 * Redacts the exact secret values the agent reaches from what is about to be stored or audited.
 * When they cannot be read, the shape-only redaction every stored row gets still applies.
 */
export async function knownValueRedactor(taskId: string): Promise<<T>(value: T) => T> {
  try {
    const values = await taskValueMatcher(taskId)
    return (value) => hideIn(values, value)
  } catch (e) {
    process.stderr.write(`scrub: exact values unavailable for ${taskId}: ${errorText(e)}\n`)
    return (value) => value
  }
}

/** Imported history with the exact secret values of the credential it lands in redacted. */
export async function redactImportedHistory(
  profileId: string,
  history: readonly BackfillMessage[],
): Promise<BackfillMessage[]> {
  const values = await profileValueMatcher(profileId)
  return history.map((row) => ({ ...row, body: hideIn(values, row.body) }))
}
