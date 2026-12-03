import { customModelId, type ModelEndpoint } from '@seti/shared'
import { sql, type Db } from '../db.js'

/** An endpoint as stored: its key's connection by id beside its name. */
export interface ModelEndpointRow extends ModelEndpoint {
  connection_id: string
}

type NewEndpoint = Omit<ModelEndpointRow, 'connection' | 'agents'>

type EndpointSettings = Pick<ModelEndpoint, 'name' | 'base_url' | 'model' | 'context_k' | 'images'>

const LIVE_CODEX = sql`runtime = 'codex' AND archived_at IS NULL`

const SELECT = sql`SELECT e.id, e.name, e.base_url, e.model, e.context_k, e.images, e.connection_id,
    c.name AS connection, e.created_at,
    (SELECT count(*)::int FROM task WHERE ${LIVE_CODEX} AND requested_model = ${customModelId('')}::text || e.name) AS agents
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
  update: async (id: string, row: EndpointSettings): Promise<void> => {
    await sql`UPDATE model_endpoint SET name = ${row.name}, base_url = ${row.base_url}, model = ${row.model},
        context_k = ${row.context_k}, images = ${row.images}
      WHERE id = ${id}`
  },
  /** The agents not archived that run on the endpoint's model, by id and title. */
  agents: async (name: string): Promise<{ id: string; title: string }[]> =>
    sql<{ id: string; title: string }[]>`SELECT id, title FROM task
      WHERE ${LIVE_CODEX} AND requested_model = ${customModelId(name)} ORDER BY created_at`,
  /** The roles whose agents start on the endpoint's model, by name. */
  roles: async (name: string): Promise<string[]> =>
    (
      await sql<{ name: string }[]>`SELECT name FROM context_pack
        WHERE kind = 'role' AND model = ${customModelId(name)} ORDER BY name`
    ).map((row) => row.name),
}
