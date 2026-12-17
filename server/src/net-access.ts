import { networkHostDetail, type AccessItem, type AgentReach, type Task } from '@seti/shared'
import { accessDefaults, taskAccess } from './store/access.js'
import { credentialAccess } from './store/credential-access.js'
import { networkHostStore } from './store/network-hosts.js'

/** Network hosts as access items: the agent's own choice, else its credential's set, else off. */
export async function netItems(overrides: Readonly<Record<string, boolean>>, profileId: string | null) {
  const [list, defaults, set] = await Promise.all([
    networkHostStore.list(),
    accessDefaults.all('nethost'),
    credentialAccess.of(profileId ?? '', 'nethost'),
  ])
  return list.map((host): AccessItem => ({
    kind: 'nethost',
    id: host.alias,
    name: host.alias,
    detail: networkHostDetail(host),
    default_enabled: defaults[host.alias] ?? false,
    credential: set[host.alias] ?? null,
    override: overrides[host.alias] ?? null,
    enabled: overrides[host.alias] ?? set[host.alias] ?? defaults[host.alias] ?? false,
    jump_for: [],
    missing_key: [],
    session: null,
    unusable: null,
  }))
}

/** The aliases of the network hosts on for an agent, the only ones its own reads show in full. */
async function hostsOn(task: Pick<Task, 'id' | 'profile_id'>): Promise<ReadonlySet<string>> {
  const items = await netItems(await taskAccess.all(task.id, 'nethost'), task.profile_id)
  return new Set(items.filter((item) => item.enabled).map((item) => item.id))
}

const KEY = 'nethost:'

/** An agent's reach as agents read it: a network host it lacks shows its alias, never where it is. */
export async function reachWithoutOtherHosts(task: Pick<Task, 'id' | 'profile_id'>, reach: AgentReach) {
  const on = await hostsOn(task)
  const hidden = (key: string) => key.startsWith(KEY) && !on.has(key.slice(KEY.length))
  return { ...reach, items: reach.items.map((item) => (hidden(item.key) ? { ...item, detail: null } : item)) }
}

/** What every agent gets by default as an agent reads it: hosts it lacks by their alias alone. */
export async function catalogWithoutOtherHosts<T extends { kind: string; id: string; detail: string | null }>(
  caller: Pick<Task, 'id' | 'profile_id'>,
  catalog: readonly T[],
): Promise<T[]> {
  const on = await hostsOn(caller)
  return catalog.map((entry) => (entry.kind === 'nethost' && !on.has(entry.id) ? { ...entry, detail: null } : entry))
}
