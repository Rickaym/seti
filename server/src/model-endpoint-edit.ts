import { connectionInput, endpointHost, type ModelEndpoint, type ModelEndpointEditRequest } from '@seti/shared'
import { setConnectionValue, updateConnection } from './connections.js'
import { tasks } from './db.js'
import { refuseDelegates } from './ea-guard.js'
import { HttpError } from './http.js'
import { connectionsNow } from './live-connections.js'
import { keyConnection, recordChange, requireEndpoint, shown } from './model-endpoints.js'
import { endpointRows } from './store/model-endpoints.js'

type Field = 'name' | 'base_url' | 'model' | 'context_k' | 'images'

const FIELD_WORDS: Record<Field, string> = {
  name: 'name',
  base_url: 'base URL',
  model: 'model',
  context_k: 'context',
  images: 'images',
}

const FIELDS = Object.keys(FIELD_WORDS) as Field[]

/** At most three names, then how many more. */
function someOf(names: readonly string[]): string {
  const more = names.length - 3
  return more > 0 ? `${names.slice(0, 3).join(', ')} and ${String(more)} more` : names.join(', ')
}

/** Refuses a rename while agents or roles name the endpoint as their model, or the name is taken. */
async function assertRenamable(before: ModelEndpoint, name: string): Promise<void> {
  if ((await endpointRows.byName(name)) !== undefined) {
    throw new HttpError(409, `An endpoint named ${name} already exists`)
  }
  const agents = (await endpointRows.agents(before.name)).map(({ title }) => `"${title}"`)
  const roles = (await endpointRows.roles(before.name)).map((role) => `the role ${role}`)
  if (agents.length + roles.length > 0) {
    throw new HttpError(
      409,
      `Keep the name ${before.name} while agents or roles run on it: ${someOf([...agents, ...roles])}`,
    )
  }
}

/** Hands the agents on the endpoint their connections and host now, so the old host leaves. */
async function moveRunning(name: string): Promise<void> {
  for (const { id } of await endpointRows.agents(name)) {
    const task = await tasks.get(id)
    if (task !== undefined) {
      await connectionsNow(task)
    }
  }
}

/**
 * Changes an endpoint as the user. A missing key keeps the stored one; a new host replaces the
 * old one in its connection and in the agents on it at once; the rest reaches them next turn.
 */
export async function editEndpoint(name: string, input: ModelEndpointEditRequest): Promise<ModelEndpoint> {
  refuseDelegates('change a custom model endpoint')
  const before = await requireEndpoint(name)
  const changed = FIELDS.filter((field) => before[field] !== input[field])
  const renamed = changed.includes('name')
  if (renamed) {
    await assertRenamable(before, input.name)
  }
  const moved = endpointHost(input.base_url) !== endpointHost(before.base_url)
  if (moved || renamed) {
    await updateConnection(before.connection_id, connectionInput.parse(keyConnection(input.name, input.base_url)))
  }
  const keyChanged = input.key !== undefined
  if (input.key !== undefined) {
    await setConnectionValue(before.connection_id, 'value', input.key)
  }
  await endpointRows.update(before.id, input)
  const after = shown(await requireEndpoint(input.name))
  if (changed.length > 0 || keyChanged) {
    const words = [...changed.map((field) => FIELD_WORDS[field]), ...(keyChanged ? ['key'] : [])]
    await recordChange(`Changed the custom endpoint ${after.name}: ${words.join(', ')}`, after, {
      changed: words,
      key_changed: keyChanged,
      previous_name: before.name,
      previous_host: endpointHost(before.base_url),
    })
  }
  if (moved) {
    await moveRunning(after.name)
  }
  return after
}
