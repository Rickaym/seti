import { randomUUID } from 'node:crypto'
import {
  connectionCreateInput,
  customEndpointName,
  customModelId,
  endpointHost,
  envFor,
  type ModelEndpoint,
  type ModelEndpointRequest,
  type OfferedModel,
  type Task,
} from '@seti/shared'
import { audit } from './audit.js'
import { createConnection, deleteConnection } from './connections.js'
import { now, sql } from './db.js'
import { refuseDelegates } from './ea-guard.js'
import { HttpError } from './http.js'
import { endpointRows, type ModelEndpointRow } from './store/model-endpoints.js'

/** The connection that holds an endpoint's key. */
const keyConnectionName = (name: string) => `endpoint_${name}`

/** The settings of the connection that holds an endpoint's key: a bearer header on its host only. */
export function keyConnection(name: string, baseUrl: string) {
  const connection = keyConnectionName(name)
  return {
    name: connection,
    kind: 'key' as const,
    env: envFor(connection),
    hosts: [endpointHost(baseUrl)],
    header: { name: 'Authorization', template: 'Bearer {{value}}' },
  }
}

export const shown = ({ connection_id: _id, ...endpoint }: ModelEndpointRow): ModelEndpoint => endpoint

/** The endpoints the user added, without a key. */
export const listEndpoints = async (): Promise<ModelEndpoint[]> => (await endpointRows.list()).map(shown)

/** Each endpoint as the model selector offers it: after Seti's proven models, marked custom. */
export const customModels = (endpoints: readonly ModelEndpoint[]): OfferedModel[] =>
  endpoints.map((endpoint) => ({ id: customModelId(endpoint.name), label: endpoint.name, efforts: [], custom: true }))

type ModelOf = Pick<Task, 'runtime' | 'requested_model'>

const endpointName = (task: ModelOf) => (task.runtime === 'codex' ? customEndpointName(task.requested_model) : null)

/** The endpoint a Codex agent runs on; null for a built-in provider's model or a removed endpoint. */
export async function endpointOf(task: ModelOf): Promise<ModelEndpointRow | null> {
  const name = endpointName(task)
  return name === null ? null : ((await endpointRows.byName(name)) ?? null)
}

/** The endpoint an agent starts on, refusing one the user removed since it was picked. */
export async function startEndpoint(task: ModelOf): Promise<ModelEndpointRow | null> {
  const row = await endpointOf(task)
  const name = endpointName(task)
  if (row === null && name !== null) {
    throw new HttpError(409, `The custom endpoint ${name} was removed; pick another model for this agent`)
  }
  return row
}

/** Audits a change to an endpoint by name, model and host; never its key. */
export async function recordChange(summary: string, endpoint: ModelEndpoint, more: object = {}): Promise<void> {
  await audit.record({
    actor: 'user',
    kind: 'system.runtime_changed',
    subject_type: 'system',
    subject_id: 'codex',
    summary,
    detail: {
      runtime: 'codex',
      endpoint: endpoint.name,
      model: endpoint.model,
      host: endpointHost(endpoint.base_url),
      context_k: endpoint.context_k,
      images: endpoint.images,
      connection: endpoint.connection,
      ...more,
    },
  })
}

/**
 * Adds an endpoint as the user: its key goes into a connection of its own that no credential
 * carries, so only agents on this model reach its host with it.
 */
export async function addEndpoint(input: ModelEndpointRequest): Promise<ModelEndpoint> {
  refuseDelegates('add a custom model endpoint')
  if ((await endpointRows.byName(input.name)) !== undefined) {
    throw new HttpError(409, `An endpoint named ${input.name} already exists`)
  }
  const connection = await createConnection(
    connectionCreateInput.parse({ ...keyConnection(input.name, input.base_url), values: { value: input.key } }),
  )
  const row = {
    id: randomUUID(),
    name: input.name,
    base_url: input.base_url,
    model: input.model,
    context_k: input.context_k,
    images: input.images,
    connection_id: connection.id,
    created_at: now(),
  }
  try {
    await endpointRows.insert(sql, row)
  } catch (e) {
    await deleteConnection(connection.id)
    throw e
  }
  const endpoint = shown({ ...row, connection: connection.name, agents: 0 })
  await recordChange(`Added the custom endpoint ${endpoint.name} for the model ${endpoint.model}`, endpoint)
  return endpoint
}

export async function requireEndpoint(name: string): Promise<ModelEndpointRow> {
  const row = await endpointRows.byName(name)
  if (row === undefined) {
    throw new HttpError(404, `No custom endpoint named ${name}`)
  }
  return row
}

/** Removes an endpoint as the user, with the connection that held its key. */
export async function removeEndpoint(name: string): Promise<void> {
  refuseDelegates('remove a custom model endpoint')
  const row = await requireEndpoint(name)
  await deleteConnection(row.connection_id)
  await recordChange(`Removed the custom endpoint ${row.name}`, shown(row))
}
