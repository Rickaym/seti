import { now } from '../db.js'
import type { WhatsappChatFacts, WhatsappLookup } from '../policy/plain-whatsapp-chat.js'
import { NAME_STALE_MS } from '../slack/destination.js'
import { whatsappNames, type WhatsappNameRow } from '../store/whatsapp-names.js'
import { sendJids } from './jid.js'

/** A name changed within this long reads with the old one, and the send asks for Open. */
const RENAME_RECENT_MS = 7 * 24 * 3_600_000

function factsOf(row: WhatsappNameRow, shared: boolean, at: number): WhatsappChatFacts {
  const stale = at - Date.parse(row.last_seen) > NAME_STALE_MS
  const { previous_name: from, renamed_at: on } = row
  const recent = from !== null && on !== null && at - Date.parse(on) < RENAME_RECENT_MS
  return {
    name: row.name,
    staleSince: stale ? row.last_seen.slice(0, 10) : null,
    renamed: recent ? { from, on: on.slice(0, 10) } : null,
    shared,
    chatted: row.chatted_at !== null,
  }
}

/** What Seti learned of the chats and people a WhatsApp call names. */
export async function whatsappLookup(input: Record<string, unknown>): Promise<WhatsappLookup> {
  const jids = sendJids(input)
  const rows = await whatsappNames.of(jids)
  const shared = await whatsappNames.shared([...rows.keys()])
  const at = Date.parse(now())
  return new Map([...rows.values()].map((row) => [row.jid, factsOf(row, shared.has(row.jid), at)]))
}
