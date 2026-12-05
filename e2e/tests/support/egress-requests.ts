import { randomUUID } from 'node:crypto'
import type { RequestPlain } from '@seti/shared'
import { openSeedDb } from './db.js'
import { paths } from './env.js'

export const HEADLINE = 'Push feat/x to acme/web'
export const SENT_BY = 'Sent by a process this agent started, not by one of its own commands'
export const REASON = 'A process this agent started sent this to GitHub, not one of its own commands'

const PLAIN: RequestPlain = {
  actions: [{ text: HEADLINE, title: null, quoted: false }],
  note: SENT_BY,
  warn: false,
  quick: false,
  message: null,
  sends: false,
  edit: null,
  email: null,
  others: 0,
  steps: null,
  accounted: false,
}

/**
 * Seeds an idle agent with the request Seti raises when a process the agent started pushes to
 * GitHub: rows that stand in for a held write, which these specs never send.
 */
export async function seedEgressWrite(title: string): Promise<string> {
  const db = openSeedDb()
  const id = randomUUID()
  const at = new Date().toISOString()
  const input = { request: 'POST github.com/acme/web.git/git-receive-pack', repository: 'acme/web', refs: ['feat/x'] }
  try {
    await db.idleTask(id, title, paths.checkout, at)
    await db.run(`UPDATE task SET blocked = ? WHERE id = ?`, `Asks to ${HEADLINE}`, id)
    await db.run(
      `INSERT INTO permission_request (id, task_id, tool_name, kind, summary, input, reason, caution, suggestions,
        editable, plain, state, created_at) VALUES (?, ?, 'GitHub', 'egress', ?, ?, ?, 'write', '[]', false, ?, 'pending', ?)`,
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
