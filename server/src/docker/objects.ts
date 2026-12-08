import { OWNER_LABEL } from './daemon.js'
import { isSet, recordOf, refuse, refuseUnknown } from './refusal.js'

/** Names Seti keeps for the folder volumes and networks it makes for agents. */
const RESERVED = /^seti-/i

function checkName(name: unknown, what: string): void {
  if (typeof name === 'string' && RESERVED.test(name)) {
    refuse(`a ${what} named ${name}; names starting with seti- are Seti's own`)
  }
}

/** Adds the agent's label filter to a list's filters, keeping every filter the client sent. */
export function withOwnerFilter(query: URLSearchParams, taskId: string): URLSearchParams {
  const raw = query.get('filters')
  let filters: Record<string, unknown> = {}
  if (raw !== null && raw !== '') {
    try {
      filters = recordOf(JSON.parse(raw) as unknown)
    } catch {
      refuse('filters it could not read')
    }
  }
  const labels = filters.label
  const asMap: Record<string, boolean> = Array.isArray(labels)
    ? Object.fromEntries(labels.map((entry) => [String(entry), true]))
    : Object.fromEntries(Object.keys(recordOf(labels)).map((key) => [key, true]))
  const out = new URLSearchParams(query)
  out.set('filters', JSON.stringify({ ...filters, label: { ...asMap, [`${OWNER_LABEL}=${taskId}`]: true } }))
  return out
}

const NETWORK_KEYS = new Set([
  'Name',
  'CheckDuplicate',
  'Driver',
  'Scope',
  'Internal',
  'Attachable',
  'Ingress',
  'IPAM',
  'EnableIPv4',
  'EnableIPv6',
  'Options',
  'Labels',
  'ConfigOnly',
  'ConfigFrom',
])
const IPAM_KEYS = new Set(['Driver', 'Config', 'Options'])
const NETWORK_OPTIONS = new Set(['com.docker.network.driver.mtu'])

/** A bridge network of the agent's own, on no host interface and with no other driver. */
export function checkNetworkCreate(raw: unknown, taskId: string): Record<string, unknown> {
  const body = recordOf(raw)
  refuseUnknown(body, NETWORK_KEYS, 'NetworkCreate')
  checkName(body.Name, 'network')
  if (isSet(body.Driver) && body.Driver !== 'bridge') {
    refuse(`the network driver ${String(body.Driver)}; only bridge`)
  }
  if (isSet(body.Scope) && body.Scope !== 'local') {
    refuse(`a network of scope ${String(body.Scope)}`)
  }
  for (const field of ['Ingress', 'ConfigOnly', 'ConfigFrom']) {
    if (isSet(body[field])) {
      refuse(`NetworkCreate.${field}`)
    }
  }
  const option = Object.keys(recordOf(body.Options)).find((key) => !NETWORK_OPTIONS.has(key))
  if (option !== undefined) {
    refuse(`the network option ${option}`)
  }
  const ipam = recordOf(body.IPAM)
  refuseUnknown(ipam, IPAM_KEYS, 'IPAM')
  if (isSet(ipam.Driver) && ipam.Driver !== 'default') {
    refuse(`the IPAM driver ${String(ipam.Driver)}`)
  }
  if (isSet(ipam.Options)) {
    refuse('IPAM options')
  }
  return { ...body, Labels: { ...recordOf(body.Labels), [OWNER_LABEL]: taskId } }
}

/** A local volume of the agent's own, with no driver options: those bind host paths. */
export function checkVolumeCreate(raw: unknown, taskId: string): Record<string, unknown> {
  const body = recordOf(raw)
  refuseUnknown(body, new Set(['Name', 'Driver', 'DriverOpts', 'Labels']), 'VolumeCreate')
  checkName(body.Name, 'volume')
  if (isSet(body.Driver) && body.Driver !== 'local') {
    refuse(`the volume driver ${String(body.Driver)}`)
  }
  if (isSet(body.DriverOpts)) {
    refuse('volume driver options: they can bind a path of this machine')
  }
  return { ...body, Labels: { ...recordOf(body.Labels), [OWNER_LABEL]: taskId } }
}

/** The endpoint settings a connect may carry: none that reach the driver. */
export function checkEndpoint(raw: unknown): void {
  if (isSet(recordOf(raw).DriverOpts)) {
    refuse('endpoint driver options')
  }
}
