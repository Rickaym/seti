import type { StoredRuntime } from '@seti/shared'
import { sql } from '../db.js'

/** A runtime as Seti last saw it: the version it pinned and the failure it told the user about. */
export interface RuntimeSeen {
  pinned: string
  failure: string | null
}

/** Where each runtime stood at Seti's last look, kept across restarts. */
export const runtimeWatch = {
  get: async (runtime: StoredRuntime): Promise<RuntimeSeen | undefined> =>
    (await sql<RuntimeSeen[]>`SELECT pinned, failure FROM runtime_watch WHERE runtime = ${runtime}`).at(0),
  set: async (runtime: StoredRuntime, seen: RuntimeSeen, at: string): Promise<void> => {
    await sql`INSERT INTO runtime_watch (runtime, pinned, failure, checked_at)
      VALUES (${runtime}, ${seen.pinned}, ${seen.failure}, ${at})
      ON CONFLICT (runtime) DO UPDATE SET pinned = excluded.pinned, failure = excluded.failure,
        checked_at = excluded.checked_at`
  },
}
