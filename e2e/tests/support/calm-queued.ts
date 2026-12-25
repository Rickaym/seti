import { randomUUID } from 'node:crypto'
import type { PrInput, SetiInput, TaskInput } from '@seti/shared'
import { openSeedDb } from './db.js'
import { paths } from './env.js'

const PR = 'https://github.com/e2e/web/pull/31'

/** One unbroken token far wider than any phone, as a pasted hash or URL arrives. */
const LONG_TOKEN = `sha256-${'a1b2c3d4e5'.repeat(11)}x`

/** A long update title: plain words, then the unbroken token, past 300 characters in all. */
export const LONG_TITLE = `CI failed on e2e/web#31 after the cursor change, ${'the orders route test keeps failing on the second page '.repeat(4)}${LONG_TOKEN}`

const update = (n: number): PrInput => ({
  source: 'pr',
  kind: 'ci_failed',
  subject: 'e2e/web#31',
  title: n === 0 ? LONG_TITLE : `CI failed again on e2e/web#31, run ${String(n + 1)}`,
  body: `Failing checks on abc123${String(n)}:\n- unit (failure)\n${LONG_TOKEN}`,
  url: `${PR}#run-${String(n)}`,
})

/** The user's answers to one of the agent's questions, which no dismissal drops. */
const ANSWERS: SetiInput = {
  source: 'seti',
  kind: 'answered',
  subject: 'Ship it now?',
  title: 'You answered: Ship it now?',
  body: 'Yes',
  url: null,
  request_id: 'e2e-group',
}

/** An idle agent holding updates for its next message: one with a long title, or three. */
export async function seedQueuedUpdates(title: string, count: 1 | 3): Promise<string> {
  return seedQueued(
    title,
    Array.from({ length: count }, (_, n) => update(n)),
  )
}

/** An idle agent whose only waiting update is the answers to its question. */
export async function seedQueuedAnswers(title: string): Promise<string> {
  return seedQueued(title, [ANSWERS])
}

async function seedQueued(title: string, inputs: readonly TaskInput[]): Promise<string> {
  const db = openSeedDb()
  const id = randomUUID()
  const at = new Date().toISOString()
  await db.idleTask(id, title, paths.checkout, { at, inputMode: 'queue' })
  await db.run(`INSERT INTO task_pr (task_id, pr_url, linked_at, source) VALUES (?, ?, ?, 'user')`, id, PR, at)
  await db.message(id, 'prompt', JSON.stringify({ text: 'Fix the orders route.' }), at)
  for (const input of inputs) {
    await db.message(id, 'input', JSON.stringify(input), at)
  }
  await db.close()
  return id
}
