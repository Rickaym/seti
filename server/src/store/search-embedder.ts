import type { EmbedderKind } from '@seti/shared'
import { sql, transaction, type Db } from '../db.js'

/** The saved embeddings endpoint as stored; its key is a sealed secret of its own. */
export interface SearchEmbedderRow {
  kind: EmbedderKind
  base_url: string | null
  model: string
  /** The length asked of the model, or null for its own. */
  dimensions: number | null
  /** The length the endpoint returned when it was saved. */
  length: number
  updated_at: string
}

/** The one embeddings endpoint the user saved for search, or none. */
export const searchEmbedderRows = {
  get: async (db: Db = sql): Promise<SearchEmbedderRow | null> => {
    const [row] = await db<SearchEmbedderRow[]>`SELECT kind, base_url, model, dimensions, length, updated_at
      FROM search_embedder WHERE id = 1`
    return row ?? null
  },
  put: async (db: Db, row: SearchEmbedderRow): Promise<void> => {
    await db`INSERT INTO search_embedder (id, kind, base_url, model, dimensions, length, updated_at)
      VALUES (1, ${row.kind}, ${row.base_url}, ${row.model}, ${row.dimensions}, ${row.length}, ${row.updated_at})
      ON CONFLICT (id) DO UPDATE SET kind = EXCLUDED.kind, base_url = EXCLUDED.base_url, model = EXCLUDED.model,
        dimensions = EXCLUDED.dimensions, length = EXCLUDED.length, updated_at = EXCLUDED.updated_at`
  },
  delete: async (db: Db): Promise<boolean> => (await db`DELETE FROM search_embedder WHERE id = 1`).count > 0,
}

/** Held while the index moves to another embedding space, so no batch of the old one lands after. */
export const SPACE_LOCK = 7_412_203

/** Which endpoint, model and length the stored vectors came from. */
export const indexSpace = {
  get: async (): Promise<string | null> =>
    (await sql<{ space: string }[]>`SELECT space FROM ea_index_space WHERE id = 1`).at(0)?.space ?? null,
  /**
   * Makes `space` the index's. When it was another, every stored vector is dropped with the
   * vector index, in one transaction, so documents are embedded again and no two spaces mix.
   * True when vectors were dropped.
   */
  enter: async (space: string): Promise<boolean> =>
    transaction(async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(${SPACE_LOCK})`
      const [row] = await tx<{ space: string }[]>`SELECT space FROM ea_index_space WHERE id = 1 FOR UPDATE`
      if (row?.space === space) {
        return false
      }
      await tx`INSERT INTO ea_index_space (id, space) VALUES (1, ${space})
        ON CONFLICT (id) DO UPDATE SET space = EXCLUDED.space`
      const dropped = await tx`UPDATE ea_doc SET embedding = NULL WHERE embedding IS NOT NULL`
      await tx`DROP INDEX IF EXISTS ea_doc_embedding`
      return dropped.count > 0
    }),
}
