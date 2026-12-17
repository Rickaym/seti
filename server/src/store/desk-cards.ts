import { sql } from '../db.js'

/** One card as stored; `card` is parsed by the caller. */
export interface DeskCardRow {
  id: number
  card: unknown
  submission_id: number | null
  /** It asked, and someone answered it. */
  answered: boolean
  created_at: string
  updated_at: string
}

interface NewCard {
  card: unknown
  callId: string | null
  /** The submission the turn serves; null in a turn the user or another source started. */
  submission: number | null
  at: string
}

/** The cards each agent showed on its desk, newest last, the oldest dropped past `keep`. */
export const deskCards = {
  add: async (taskId: string, { card, callId, submission, at }: NewCard, keep: number): Promise<number> => {
    const [row] = await sql<{ id: number }[]>`INSERT INTO desk_card
        (task_id, card, call_id, submission_id, created_at, updated_at)
      VALUES (${taskId}, ${JSON.stringify(card)}::text::jsonb, ${callId}, ${submission}, ${at}, ${at}) RETURNING id`
    await sql`DELETE FROM desk_card WHERE task_id = ${taskId} AND id NOT IN
      (SELECT id FROM desk_card WHERE task_id = ${taskId} ORDER BY id DESC LIMIT ${keep})`
    return Number(row?.id)
  },
  /**
   * Puts a card in place of an earlier one of the same agent and the same submission, none for
   * none; false when it has no such card.
   */
  replace: async (taskId: string, id: number, edit: Omit<NewCard, 'callId'>): Promise<boolean> =>
    (
      await sql`UPDATE desk_card SET card = ${JSON.stringify(edit.card)}::text::jsonb, updated_at = ${edit.at}
        WHERE task_id = ${taskId} AND id = ${id} AND submission_id IS NOT DISTINCT FROM ${edit.submission}
        RETURNING id`
    ).length > 0,
  /** The agent's newest cards, oldest first, as the desk shows them. */
  recent: async (taskId: string, limit: number): Promise<DeskCardRow[]> =>
    (
      await sql<
        DeskCardRow[]
      >`SELECT id, card, submission_id, answered_by IS NOT NULL AS answered, created_at, updated_at
        FROM desk_card WHERE task_id = ${taskId} ORDER BY id DESC LIMIT ${limit}`
    ).toReversed(),
  get: async (taskId: string, id: number): Promise<DeskCardRow | undefined> =>
    (
      await sql<
        DeskCardRow[]
      >`SELECT id, card, submission_id, answered_by IS NOT NULL AS answered, created_at, updated_at
        FROM desk_card WHERE task_id = ${taskId} AND id = ${id}`
    ).at(0),
  /** The newest of the agent's cards that asks people something, the only one that takes answers. */
  latestAsking: async (taskId: string): Promise<number | null> =>
    (
      await sql<{ id: number }[]>`SELECT id FROM desk_card WHERE task_id = ${taskId} AND card ? 'ask'
        ORDER BY id DESC LIMIT 1`
    ).at(0)?.id ?? null,
}
