import { sql } from '../db.js'
import { nameKey } from '../whatsapp/names.js'

/** A chat Seti saw: its JID, the name beside it if any, and whether a message passed in it. */
export interface WhatsappSighting {
  jid: string
  group: boolean
  name: string | null
  chatted: boolean
}

/** What Seti knows of one chat. */
export interface WhatsappNameRow {
  jid: string
  is_group: boolean
  name: string | null
  previous_name: string | null
  renamed_at: string | null
  first_seen: string
  /** When Seti last saw the chat under its name. */
  last_seen: string
  /** When Seti first saw a message pass in the chat; null before one. */
  chatted_at: string | null
}

const renames = sql`whatsapp_name.name IS NOT NULL AND excluded.name IS NOT NULL
  AND whatsapp_name.name <> excluded.name`

export const whatsappNames = {
  /**
   * Stores what Seti saw: a new name keeps the one it replaces and when, and a sighting without a
   * name only notes that a message passed. Returns the JIDs whose name is new or changed, or whose
   * first message Seti just saw.
   */
  learn: async (sightings: readonly WhatsappSighting[], source: string, at: string): Promise<string[]> => {
    const before = await whatsappNames.of(sightings.map((one) => one.jid))
    for (const { jid, group, name, chatted } of sightings) {
      const key = name === null ? null : nameKey(name)
      await sql`INSERT INTO whatsapp_name (jid, is_group, name, name_key, source, first_seen, last_seen, chatted_at)
        VALUES (${jid}, ${group}, ${name}, ${key}, ${source}, ${at}, ${at}, ${chatted ? at : null})
        ON CONFLICT (jid) DO UPDATE SET
          previous_name = CASE WHEN ${renames} THEN whatsapp_name.name ELSE whatsapp_name.previous_name END,
          renamed_at = CASE WHEN ${renames} THEN excluded.last_seen ELSE whatsapp_name.renamed_at END,
          name = COALESCE(excluded.name, whatsapp_name.name),
          name_key = COALESCE(excluded.name_key, whatsapp_name.name_key),
          source = CASE WHEN excluded.name IS NULL THEN whatsapp_name.source ELSE excluded.source END,
          last_seen = CASE WHEN excluded.name IS NULL THEN whatsapp_name.last_seen ELSE excluded.last_seen END,
          chatted_at = COALESCE(whatsapp_name.chatted_at, excluded.chatted_at)`
    }
    const changed = sightings.filter((one) => {
      const known = before.get(one.jid)
      return (one.name !== null && known?.name !== one.name) || (one.chatted && (known?.chatted_at ?? null) === null)
    })
    return [...new Set(changed.map((one) => one.jid))]
  },
  /** What Seti knows of these chats; an unknown JID is absent. */
  of: async (jids: readonly string[]): Promise<Map<string, WhatsappNameRow>> => {
    const unique = [...new Set(jids)]
    if (unique.length === 0) {
      return new Map()
    }
    const rows = await sql<WhatsappNameRow[]>`SELECT jid, is_group, name, previous_name, renamed_at, first_seen,
      last_seen, chatted_at FROM whatsapp_name WHERE jid IN ${sql(unique)}`
    return new Map(rows.map((row) => [row.jid, row]))
  },
  /** The JIDs among these whose name reads like the name of another chat Seti knows. */
  shared: async (jids: readonly string[]): Promise<Set<string>> => {
    const unique = [...new Set(jids)]
    if (unique.length === 0) {
      return new Set()
    }
    const rows = await sql<{ jid: string }[]>`SELECT mine.jid FROM whatsapp_name mine
      WHERE mine.jid IN ${sql(unique)} AND EXISTS (SELECT 1 FROM whatsapp_name other
        WHERE other.name_key = mine.name_key AND other.jid <> mine.jid)`
    return new Set(rows.map((row) => row.jid))
  },
}
