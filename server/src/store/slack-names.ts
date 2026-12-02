import { sql } from '../db.js'

/** A Slack id with the name Seti saw beside it. */
export interface SlackName {
  id: string
  kind: 'channel' | 'user'
  name: string
}

export const slackNames = {
  /**
   * Stores what Seti saw; a newer sighting replaces the name and when it was last seen. Returns the
   * names Seti did not know before, new or renamed.
   */
  learn: async (names: readonly SlackName[], source: string, at: string): Promise<SlackName[]> => {
    const before = await slackNames.of(names.map((entry) => entry.id))
    for (const { id, kind, name } of names) {
      await sql`INSERT INTO slack_name (id, kind, name, source, learned_at)
        VALUES (${id}, ${kind}, ${name}, ${source}, ${at})
        ON CONFLICT (id) DO UPDATE SET kind = excluded.kind, name = excluded.name, source = excluded.source,
          learned_at = excluded.learned_at`
    }
    return names.filter((entry) => before.get(entry.id) !== entry.name)
  },
  /** The name Seti knows for an id and when it last saw it; undefined when it knows none. */
  seen: async (id: string): Promise<{ name: string; learned_at: string } | undefined> => {
    const [row] = await sql<{ name: string; learned_at: string }[]>`SELECT name, learned_at FROM slack_name
      WHERE id = ${id}`
    return row
  },
  /** The ids Seti knows by this exact name and kind, at most three. */
  named: async (name: string, kind: SlackName['kind']): Promise<string[]> =>
    (
      await sql<{ id: string }[]>`SELECT id FROM slack_name WHERE name = ${name} AND kind = ${kind}
        ORDER BY id LIMIT 3`
    ).map((row) => row.id),
  /** The names Seti knows for these ids; an unknown id is absent. */
  of: async (ids: readonly string[]): Promise<Map<string, string>> => {
    const unique = [...new Set(ids)]
    if (unique.length === 0) {
      return new Map()
    }
    const rows = await sql<{ id: string; name: string }[]>`SELECT id, name FROM slack_name WHERE id IN ${sql(unique)}`
    return new Map(rows.map((row) => [row.id, row.name]))
  },
}
