import { whatsappDisplay } from '../whatsapp/fields.js'
import { whatsappJid } from '../whatsapp/jid.js'
import { oneLineName } from './plain-message.js'

/** What Seti knows of one chat when it words a call, from the names it learned (PERM-29). */
export interface WhatsappChatFacts {
  name: string | null
  /** The day Seti last saw the name, when that is long ago; null otherwise. */
  staleSince: string | null
  /** The name before a recent change, and the day it changed; null otherwise. */
  renamed: { from: string; on: string } | null
  /** Whether another chat goes by the same name or one that reads like it. */
  shared: boolean
  /** Whether Seti saw a message pass in the chat. */
  chatted: boolean
}

/** Facts by JID, for the chats and people a call names. */
export type WhatsappLookup = ReadonlyMap<string, WhatsappChatFacts>

/** A chat as a request names it. */
export interface Chat {
  /** Its name, else its number, else that Seti does not know it. */
  who: string
  /** The number, or the end of its id, shown muted beside the name; null when nothing is added. */
  detail: string | null
  group: boolean
  /** Whether Seti knows a name for it at all. */
  named: boolean
  /** Whether the name is fresh and nothing about it asks for a careful read. */
  known: boolean
  chatted: boolean
  notes: string[]
  /** Whether a note asks for a careful read: a recent rename or a name another chat shares. */
  warn: boolean
}

const unnamed = (id: NonNullable<ReturnType<typeof whatsappJid>>, chatted: boolean): Chat => ({
  who: whatsappDisplay(id.jid, null),
  detail: id.phone === null && !id.group ? `ID ending ${id.tail}` : null,
  group: id.group,
  named: false,
  known: false,
  chatted,
  notes: [],
  warn: false,
})

/** The chat a JID names, with what Seti knows of it; null for a value that names no chat. */
export function chatOf(value: unknown, look: WhatsappLookup): Chat | null {
  const id = whatsappJid(value)
  if (id === null) {
    return null
  }
  const facts = look.get(id.jid)
  if (facts?.name === null || facts === undefined) {
    return unnamed(id, facts?.chatted === true)
  }
  const who = whatsappDisplay(id.jid, facts.name)
  const flagged = facts.renamed !== null || facts.shared
  const notes = [
    facts.renamed === null ? '' : `Named "${oneLineName(facts.renamed.from, 60)}" until ${facts.renamed.on}`,
    facts.shared ? `Another chat goes by a name like "${who}"` : '',
    facts.staleSince === null ? '' : `Name last seen ${facts.staleSince}`,
  ].filter((note) => note !== '')
  const groupId = flagged ? `Group ID ending ${id.tail}` : null
  return {
    who,
    detail: id.phone ?? (id.group ? groupId : `ID ending ${id.tail}`),
    group: id.group,
    named: true,
    known: !flagged && facts.staleSince === null,
    chatted: facts.chatted,
    notes,
    warn: flagged,
  }
}
