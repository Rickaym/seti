import type { ModelEndpoint } from '@seti/shared'
import { sql, type Db } from '../db.js'

/** An endpoint as stored: its key's connection by id beside its name. */
export interface ModelEndpointRow extends ModelEndpoint {
  connection_id: string
}

type NewEndpoint = Omit<ModelEndpointRow, 'connection'>

const SELECT = sql`SELECT e.id, e.name, e.base_url, e.model, e.context_k, e.images, e.connection_id,
    c.name AS connection, e.created_at
  FROM model_endpoint e JOIN connection c ON c.id = e.connection_id`

/** The custom endpoints the user added, and the connection each one's key is in. */
export const endpointRows = {
  list: async (): Promise<ModelEndpointRow[]> => sql<ModelEndpointRow[]>`${SELECT} ORDER BY e.created_at, e.name`,
  byName: async (name: string): Promise<ModelEndpointRow | undefined> => {
    const [row] = await sql<ModelEndpointRow[]>`${SELECT} WHERE e.name = ${name}`
    return row
  },
  insert: async (db: Db, row: NewEndpoint): Promise<void> => {
    await db`INSERT INTO model_endpoint (id, name, base_url, model, context_k, images, connection_id, created_at)
      VALUES (${row.id}, ${row.name}, ${row.base_url}, ${row.model}, ${row.context_k}, ${row.images},
        ${row.connection_id}, ${row.created_at})`
  },
}
