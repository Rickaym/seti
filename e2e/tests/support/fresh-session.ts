import { randomUUID } from 'node:crypto'
import { openSeedDb } from './db.js'
import { paths } from './env.js'

/** What the seeded chat says, in transcript order, around the note of a new session. */
export const FRESH_SESSION = {
  earlier: 'Draft the release notes for 2.4.',
  earlierReply: 'The release notes for 2.4 are in docs/releases/2.4.md.',
  message: 'Pick up the release notes again.',
  note:
    'Claude Code could not resume the earlier conversation, so the agent continues in a new session ' +
    'with a brief of its work. The conversation above stays here.',
  reply: 'Picking up from the brief: the 2.4 notes still need the migration section.',
} as const

const assistant = (session: string, text: string) => ({
  type: 'assistant',
  session_id: session,
  uuid: randomUUID(),
  parent_tool_use_id: null,
  message: { id: randomUUID(), type: 'message', role: 'assistant', model: 'claude', content: [{ type: 'text', text }] },
})

/** An idle agent whose runtime no longer had its session, so it went on in a new one. */
export async function seedFreshSession(title: string): Promise<string> {
  const db = openSeedDb()
  const id = randomUUID()
  const start = Date.now() - 40 * 24 * 60 * 60_000
  await db.idleTask(id, title, paths.checkout, new Date(start).toISOString())
  const rows: [string, unknown, number][] = [
    ['prompt', { text: FRESH_SESSION.earlier }, start],
    ['sdk', assistant('earlier-session', FRESH_SESSION.earlierReply), start + 60_000],
    ['prompt', { text: FRESH_SESSION.message }, Date.now() - 60_000],
    ['seti', { error: FRESH_SESSION.note, session: 'fresh' }, Date.now() - 58_000],
    ['sdk', assistant('new-session', FRESH_SESSION.reply), Date.now() - 50_000],
  ]
  for (const [kind, payload, at] of rows) {
    await db.message(id, kind, JSON.stringify(payload), new Date(at).toISOString())
  }
  await db.close()
  return id
}
