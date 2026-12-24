import type { NodeAnswer, NodeAsk, Task } from '@seti/shared'
import { audit } from './audit.js'
import { refuseDelegates } from './ea-guard.js'
import { mapJsonStrings, scrubOutput, scrubOutputJson, type OutputFinding } from './output-scrub.js'
import { STORED_MARK } from './scrub-session.js'
import { taskOutputScrub } from './store/access.js'
import { taskValueMatcher } from './task-secret-values.js'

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

function merged(lists: readonly OutputFinding[][]): OutputFinding[] {
  const counts = new Map<string, number>()
  for (const { kind, count } of lists.flat()) {
    counts.set(kind, (counts.get(kind) ?? 0) + count)
  }
  return [...counts].map(([kind, count]) => ({ kind, count }))
}

/** Answers `output.scrub`: the texts scrubbed while the switch is on, else exactly as sent. */
export async function answerOutputScrub(
  taskId: string,
  { texts }: NodeAsk<'output.scrub'>,
): Promise<NodeAnswer<'output.scrub'>> {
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

/** A payload about to be stored, with the exact secret values the agent reaches redacted. */
export async function redactKnownValues<T>(taskId: string, payload: T): Promise<T> {
  const values = await taskValueMatcher(taskId)
  return values.empty ? payload : (mapJsonStrings(payload, (text) => values.hide(text, STORED_MARK)) as T)
}
