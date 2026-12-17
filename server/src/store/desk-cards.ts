import { sql } from '../db.js'

interface NewCard {
  card: unknown
  callId: string | null
  at: string
}

/** The cards each agent showed on its desk, newest last, the oldest dropped past `keep`. */
export const deskCards = {
  add: async (taskId: string, { card, callId, at }: NewCard, keep: number): Promise<number> => {
    const [row] = await sql<{ id: number }[]>`INSERT INTO desk_card (task_id, card, call_id, created_at, updated_at)
      VALUES (${taskId}, ${JSON.stringify(card)}::text::jsonb, ${callId}, ${at}, ${at}) RETURNING id`
    await sql`DELETE FROM desk_card WHERE task_id = ${taskId} AND id NOT IN
      (SELECT id FROM desk_card WHERE task_id = ${taskId} ORDER BY id DESC LIMIT ${keep})`
    return Number(row?.id)
  },
  /** Puts a card in place of an earlier one of the same agent; false when it has no such card. */
  replace: async (taskId: string, id: number, card: unknown, at: string): Promise<boolean> =>
    (
      await sql`UPDATE desk_card SET card = ${JSON.stringify(card)}::text::jsonb, updated_at = ${at}
        WHERE task_id = ${taskId} AND id = ${id} RETURNING id`
    ).length > 0,
  /** Cards the agent showed since its latest prompt, which started the turn it is in. */
  thisTurn: async (taskId: string): Promise<number> => {
    const [row] = await sql<{ count: number }[]>`SELECT count(*)::int AS count FROM desk_card
      WHERE task_id = ${taskId} AND created_at >= COALESCE(
        (SELECT max(created_at) FROM task_message WHERE task_id = ${taskId} AND kind = 'prompt'), '')`
    return row?.count ?? 0
  },
}
