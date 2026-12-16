import { tasks } from '../db.js'

const LEDGER_LINE =
  'Seti keeps a friction ledger of your own failed tool calls, refusals, permission waits and loops, ' +
  'as counts and error codes with no text. Before you retry a call that failed the same way, or after ' +
  'a refusal, read it with find_in_transcript where=friction.'

/** Tells an agent that can read its own friction ledger that it exists and when to look. */
export async function frictionContext(taskId: string): Promise<string | null> {
  const task = await tasks.get(taskId)
  return task === undefined || task.seti_control === 'off' ? null : LEDGER_LINE
}
