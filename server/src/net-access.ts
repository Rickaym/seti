import { networkHostDetail, type AccessItem } from '@seti/shared'
import { accessDefaults } from './store/access.js'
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
