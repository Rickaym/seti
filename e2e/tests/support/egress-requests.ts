import { randomUUID } from 'node:crypto'
import type { RequestPlain } from '@seti/shared'
import { openSeedDb } from './db.js'
import { paths } from './env.js'

export const HEADLINE = 'Merge acme/web#12 by squash'
export const TITLE = 'Fix login on Safari'
export const FACTS = 'CI passing, approved'
export const REASON = "Merges ask. From a process the agent's `pnpm test` started"

const PLAIN: RequestPlain = {
  actions: [{ text: HEADLINE, title: TITLE, quoted: false }],
  note: FACTS,
  warn: false,
  quick: true,
  message: null,
  sends: false,
  edit: null,
  email: null,
  others: 0,
  steps: null,
  accounted: true,
}

/**
 * Seeds an idle agent with the request Seti raises when a process the agent started merges a PR
 * through GitHub's API: rows that stand in for a held merge, which these specs never send.
 */
export async function seedEgressMerge(title: string): Promise<string> {
  const db = openSeedDb()
  const id = randomUUID()
  const at = new Date().toISOString()
  const input = { request: 'PUT api.github.com/repos/acme/web/pulls/12/merge', repository: 'acme/web', refs: [] }
  try {
    await db.idleTask(id, title, paths.checkout, at)
    await db.run(`UPDATE task SET blocked = ? WHERE id = ?`, `Asks to ${HEADLINE}`, id)
    await db.run(
      `INSERT INTO permission_request (id, task_id, tool_name, kind, summary, input, reason, caution, suggestions,
        editable, plain, state, created_at) VALUES (?, ?, 'GitHub', 'egress', ?, ?, ?, NULL, '[]', false, ?, 'pending', ?)`,
      randomUUID(),
      id,
      input.request,
      JSON.stringify(input, null, 2),
      REASON,
      JSON.stringify(PLAIN),
      at,
    )
  } finally {
    await db.close()
  }
  return id
}
