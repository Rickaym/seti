import type { AwayAgent, AwayHours, AwayMode, AwayOutcome } from '@seti/shared'
import { now, sql } from '../db.js'

/** Away as stored: on while `since` is set. */
export interface AwayRow {
  since: string | null
  until: string | null
  message: string | null
  mode: AwayMode
  /** The hours the last Away was set to last; null when it lasted until turned off. */
  last_hours: AwayHours | null
}

const OFF: AwayRow = { since: null, until: null, message: null, mode: 'hold', last_hours: null }

/** A request Away answered, as the agent asked it within one Away. */
export interface NewAwayItem {
  away_since: string
  task_id: string
  outcome: AwayOutcome
  /** The same request asked again has the same key. */
  ask_key: string
  what: string
}

interface ItemRecord {
  task_id: string
  task_title: string
  outcome: AwayOutcome
  what: string
  repeats: number
  created_at: string
}

/** Groups one Away's items by agent, in the order the agents first asked. */
function byAgent(rows: readonly ItemRecord[]): AwayAgent[] {
  const agents = new Map<string, AwayAgent>()
  for (const row of rows) {
    const agent = agents.get(row.task_id) ?? {
      task_id: row.task_id,
      task_title: row.task_title,
      denied: 0,
      answered: 0,
      shelved: 0,
      allowed: 0,
      items: [],
    }
    agent[row.outcome] += 1
    agent.items.push({ outcome: row.outcome, what: row.what, repeats: row.repeats, at: row.created_at })
    agents.set(row.task_id, agent)
  }
  return [...agents.values()]
}

export const away = {
  get: async (): Promise<AwayRow> =>
    (await sql<AwayRow[]>`SELECT since, until, message, mode, last_hours FROM away_settings WHERE id = 1`).at(0) ?? OFF,
  /** Turns Away on from `since` for `hours`, kept for the next start; false when it was on already. */
  start: async (since: string, until: string | null, hours: AwayHours | null): Promise<boolean> =>
    (
      await sql`INSERT INTO away_settings (id, since, until, last_hours, updated_at)
        VALUES (1, ${since}, ${until}, ${hours}, ${now()})
        ON CONFLICT (id) DO UPDATE SET since = excluded.since, until = excluded.until,
          last_hours = excluded.last_hours, updated_at = excluded.updated_at
        WHERE away_settings.since IS NULL`
    ).count > 0,
  /** Turns off the Away that began at `since`; false when another change came first. */
  end: async (since: string, at: string): Promise<boolean> =>
    (
      await sql`UPDATE away_settings SET since = NULL, until = NULL, updated_at = ${at}
        WHERE id = 1 AND since = ${since}`
    ).count > 0,
  setMode: async (mode: AwayMode): Promise<void> => {
    await sql`INSERT INTO away_settings (id, mode, updated_at) VALUES (1, ${mode}, ${now()})
      ON CONFLICT (id) DO UPDATE SET mode = excluded.mode, updated_at = excluded.updated_at`
  },
  setMessage: async (message: string | null): Promise<void> => {
    await sql`INSERT INTO away_settings (id, message, updated_at) VALUES (1, ${message}, ${now()})
      ON CONFLICT (id) DO UPDATE SET message = excluded.message, updated_at = excluded.updated_at`
  },
  /**
   * Records a request Away answered and returns how many times the agent asked it before in this
   * Away: 0 the first time, when the row is new.
   */
  record: async (item: NewAwayItem): Promise<number> => {
    const [row] = await sql<{ repeats: number }[]>`INSERT INTO away_item
        (away_since, task_id, outcome, ask_key, what, created_at)
      VALUES (${item.away_since}, ${item.task_id}, ${item.outcome}, ${item.ask_key}, ${item.what}, ${now()})
      ON CONFLICT (away_since, task_id, ask_key) DO UPDATE SET repeats = away_item.repeats + 1
      RETURNING repeats`
    return row?.repeats ?? 0
  },
  /** One Away's items by agent. */
  summary: async (since: string): Promise<AwayAgent[]> =>
    byAgent(
      await sql<ItemRecord[]>`SELECT i.task_id, t.title AS task_title, i.outcome, i.what, i.repeats, i.created_at
        FROM away_item i JOIN task t ON t.id = i.task_id
        WHERE i.away_since = ${since} ORDER BY i.id`,
    ),
  /** Marks the agents of one Away told that the user is back; returns those not told before. */
  tell: async (since: string): Promise<string[]> =>
    (
      await sql<{ task_id: string }[]>`UPDATE away_item SET told_at = ${now()}
        WHERE away_since = ${since} AND told_at IS NULL RETURNING task_id`
    )
      .map((row) => row.task_id)
      .filter((id, index, ids) => ids.indexOf(id) === index),
}
