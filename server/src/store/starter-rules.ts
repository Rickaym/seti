import { now, sql } from '../db.js'

/** The servers whose starter rules the user declined. */
export const starterDeclines = {
  list: async (): Promise<string[]> =>
    (await sql<{ server: string }[]>`SELECT server FROM starter_rule_decline ORDER BY server`).map((row) => row.server),
  /** Records the decline; false when the server was declined already. */
  add: async (server: string): Promise<boolean> =>
    (
      await sql`INSERT INTO starter_rule_decline (server, declined_at) VALUES (${server}, ${now()})
        ON CONFLICT DO NOTHING`
    ).count > 0,
}
