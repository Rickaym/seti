import type { EaEffort, EaModelApi, EaProviderKind } from '@seti/shared'
import { sql, type Db } from '../db.js'

/** The saved provider as stored; its key is a sealed secret of its own. */
export interface EaProviderRow {
  kind: EaProviderKind
  api: EaModelApi
  base_url: string | null
  model: string
  effort: EaEffort
  updated_at: string
}

/** The one provider the user saved for the EA, or none. */
export const eaProviderRows = {
  get: async (db: Db = sql): Promise<EaProviderRow | null> => {
    const [row] = await db<EaProviderRow[]>`SELECT kind, api, base_url, model, effort, updated_at
      FROM ea_provider WHERE id = 1`
    return row ?? null
  },
  put: async (db: Db, row: EaProviderRow): Promise<void> => {
    await db`INSERT INTO ea_provider (id, kind, api, base_url, model, effort, updated_at)
      VALUES (1, ${row.kind}, ${row.api}, ${row.base_url}, ${row.model}, ${row.effort}, ${row.updated_at})
      ON CONFLICT (id) DO UPDATE SET kind = EXCLUDED.kind, api = EXCLUDED.api, base_url = EXCLUDED.base_url,
        model = EXCLUDED.model, effort = EXCLUDED.effort, updated_at = EXCLUDED.updated_at`
  },
  delete: async (db: Db): Promise<boolean> => (await db`DELETE FROM ea_provider WHERE id = 1`).count > 0,
}
