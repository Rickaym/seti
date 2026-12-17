import {
  NETWORK_KINDS,
  networkAddress,
  networkHostDetail,
  rulesText,
  type NetworkHost,
  type NetworkHostsStatus,
  type NetworkHostValues,
} from '@seti/shared'
import { audit } from './audit.js'
import { refuseDelegates } from './ea-guard.js'
import { HttpError } from './http.js'
import { accessDefaults } from './store/access.js'
import { networkHostStore, type NetworkHostRow } from './store/network-hosts.js'
import { signalWorkspaces } from './workspace/dir.js'

const WHAT = 'change network hosts'

function view(
  row: NetworkHostRow,
  defaults: Readonly<Record<string, boolean>>,
  sets: readonly { profile_id: string; profile_name: string; alias: string }[],
): NetworkHost {
  const named = networkAddress(row.address)
  return {
    ...row,
    address_kind: named.kind ?? 'name',
    default_enabled: defaults[row.alias] ?? false,
    sets: sets.filter((set) => set.alias === row.alias).map((set) => ({ id: set.profile_id, name: set.profile_name })),
  }
}

/** Every network host with its default and the credentials that bundle it; nothing is secret. */
export async function networkHostsStatus(): Promise<NetworkHostsStatus> {
  const [rows, defaults, sets] = await Promise.all([
    networkHostStore.list(),
    accessDefaults.all('nethost'),
    networkHostStore.sets(),
  ])
  return { hosts: rows.map((row) => view(row, defaults, sets)) }
}

const detailOf = (alias: string, host: NetworkHostValues) => ({
  alias,
  address: host.address,
  kind: host.kind,
  rules: rulesText(host.rules),
  private: host.private,
})

const kindLabel = (host: NetworkHostValues) => NETWORK_KINDS[host.kind].label

/** One host per address: a second spelling of an address another host has is that host. */
function refuseSameAddress(list: readonly NetworkHostRow[], alias: string, host: NetworkHostValues): void {
  const other = list.find((row) => row.alias !== alias && row.address === host.address)
  if (other !== undefined) {
    throw new HttpError(409, `${other.alias} already names ${host.address}; add the ports there`)
  }
}

export async function createNetworkHost(alias: string, host: NetworkHostValues): Promise<NetworkHostsStatus> {
  refuseDelegates(WHAT)
  const list = await networkHostStore.list()
  if (list.some((row) => row.alias.toLowerCase() === alias.toLowerCase())) {
    throw new HttpError(409, `There is already a network host ${alias}`)
  }
  refuseSameAddress(list, alias, host)
  await networkHostStore.insert(alias, host)
  await audit.record({
    actor: 'user',
    kind: 'system.network_host_created',
    subject_type: 'system',
    subject_id: `nethost:${alias}`,
    summary: `Added the network host ${alias} (${kindLabel(host)}): ${networkHostDetail(host)}, off for every agent`,
    detail: detailOf(alias, host),
  })
  signalWorkspaces('task')
  return networkHostsStatus()
}

function changesOf(before: NetworkHostRow, after: NetworkHostValues): string[] {
  const pairs: [string, string, string][] = [
    ['address', before.address, after.address],
    ['kind', NETWORK_KINDS[before.kind].label, kindLabel(after)],
    ['ports', rulesText(before.rules), rulesText(after.rules)],
    ['private network', before.private ? 'on' : 'off', after.private ? 'on' : 'off'],
  ]
  return pairs.filter(([, from, to]) => from !== to).map(([what, from, to]) => `${what}: ${from} -> ${to}`)
}

async function requireHost(alias: string): Promise<NetworkHostRow> {
  const row = await networkHostStore.get(alias)
  if (row === undefined) {
    throw new HttpError(404, `No network host ${alias}`)
  }
  return row
}

export async function updateNetworkHost(alias: string, host: NetworkHostValues): Promise<NetworkHostsStatus> {
  refuseDelegates(WHAT)
  const before = await requireHost(alias)
  refuseSameAddress(await networkHostStore.list(), alias, host)
  const changes = changesOf(before, host)
  if (changes.length === 0) {
    return networkHostsStatus()
  }
  await networkHostStore.update(alias, host)
  await audit.record({
    actor: 'user',
    kind: 'system.network_host_changed',
    subject_type: 'system',
    subject_id: `nethost:${alias}`,
    summary: `Changed the network host ${alias}: ${changes.join('; ')}`,
    detail: { ...detailOf(alias, host), changes },
  })
  signalWorkspaces('task')
  return networkHostsStatus()
}

/** Deletes a host with its default, agents' choices and set entries. */
export async function deleteNetworkHost(alias: string): Promise<NetworkHostsStatus> {
  refuseDelegates(WHAT)
  await requireHost(alias)
  const sets = await networkHostStore.delete(alias)
  await audit.record({
    actor: 'user',
    kind: 'system.network_host_deleted',
    subject_type: 'system',
    subject_id: `nethost:${alias}`,
    summary: `Deleted the network host ${alias}`,
    detail: { alias, removed_from_sets: sets },
  })
  signalWorkspaces('task')
  return networkHostsStatus()
}
