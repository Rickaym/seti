import dns from 'node:dns/promises'
import net from 'node:net'
import os from 'node:os'
import {
  embeddedIpv4,
  entryHost,
  ipLiteral,
  isHostPattern,
  MACHINE_REFUSAL,
  machineClass,
  machineHostRefusal,
  type MachineClass,
} from '@seti/shared'
import type { Target } from './egress-answers.js'
import { errorText } from './error-text.js'

/** Every address on this machine's interfaces, read now, so one added since start counts. */
export const ownAddresses = (): string[] =>
  Object.values(os.networkInterfaces()).flatMap((list) => (list ?? []).map((each) => each.address))

/** Interfaces of container and VM bridges on this machine, whose whole subnets are its own. */
const BRIDGE = /^(?:docker\d*|br-.+|virbr\d*|cni\d*|podman\d*|lxcbr\d*|lxdbr\d*)$/

const withoutZone = (address: string) => address.split('%')[0] ?? address

/** The subnets of this machine's local bridges, read now, so a network created since counts. */
function bridgeSubnets(): net.BlockList {
  const list = new net.BlockList()
  for (const [name, addresses] of Object.entries(os.networkInterfaces())) {
    if (!BRIDGE.test(name)) {
      continue
    }
    for (const { cidr, family } of addresses ?? []) {
      const [prefix = '', bits = ''] = (cidr ?? '').split('/')
      if (prefix !== '' && bits !== '') {
        list.addSubnet(withoutZone(prefix), Number(bits), family === 'IPv4' ? 'ipv4' : 'ipv6')
      }
    }
  }
  return list
}

/** Whether an address, or the IPv4 it embeds, is on one of this machine's local bridges. */
function onLocalBridge(address: string): boolean {
  const bridges = bridgeSubnets()
  const v4 = embeddedIpv4(address)
  const bare = withoutZone(address.replace(/^\[|\]$/g, ''))
  return v4 !== null ? bridges.check(v4, 'ipv4') : net.isIPv6(bare) && bridges.check(bare, 'ipv6')
}

/**
 * Where an address falls on the hard refuse list, this machine's interfaces and the containers on
 * its local bridges included; null when it is off the list.
 */
export function localClass(address: string): MachineClass | null {
  return machineClass(address, ownAddresses()) ?? (onLocalBridge(address) ? 'this_machine' : null)
}

/** Every address a name resolves to, as the proxy resolves it. */
export type LookupAll = (name: string) => Promise<readonly { address: string }[]>

const lookupAll: LookupAll = async (name) => dns.lookup(name, { all: true })

/** A host the hard refuse list stopped; no allowlist entry, default or credential lifts it. */
export class MachineRefused extends Error {
  readonly host: string
  readonly class: MachineClass

  constructor(host: string, refused: MachineClass) {
    super(`Seti refused ${host}: ${MACHINE_REFUSAL}`)
    this.host = host
    this.class = refused
  }
}

/**
 * Where the proxy connects for a target, or why it cannot: a refusal of the hard refuse list,
 * reported once here, or the upstream's own failure.
 */
export async function reachAddress(
  address: (host: string, port: number) => Promise<Target>,
  target: Target,
  onMachineRefused?: (host: string, port: number, refused: MachineClass) => void,
): Promise<Target | Error> {
  try {
    return await address(target.host, target.port)
  } catch (e) {
    if (e instanceof MachineRefused) {
      onMachineRefused?.(target.host, target.port, e.class)
      return e
    }
    return new Error(`Seti sandbox proxy could not reach ${target.host}: ${errorText(e)}`)
  }
}

/** The status and reason phrase a refused CONNECT answers with; ssh masters read the phrase. */
export const unreached = (e: Error): [number, string] =>
  e instanceof MachineRefused ? [403, MACHINE_REFUSAL] : [502, 'Bad Gateway']

/** The first of the addresses on the hard refuse list, with its class; null when none is. */
function firstRefused(addresses: readonly string[]): MachineClass | null {
  for (const address of addresses) {
    const refused = localClass(address)
    if (refused !== null) {
      return refused
    }
  }
  return null
}

const LOCAL_NAME = /^(?:.+\.)?localhost$/

/**
 * The one address the proxy connects to for a host: the literal itself, or the first answer of a
 * single lookup, after every address of that answer passed the hard refuse list. Throws
 * MachineRefused when one did not.
 */
export async function checkedAddress(host: string, lookup: LookupAll = lookupAll): Promise<string> {
  const name = host.toLowerCase().replace(/\.$/, '')
  if (LOCAL_NAME.test(name)) {
    throw new MachineRefused(host, 'loopback')
  }
  const literal = ipLiteral(name)
  const addresses = literal === null ? (await lookup(name)).map((each) => each.address) : [literal]
  const refused = firstRefused(addresses)
  if (refused !== null) {
    throw new MachineRefused(host, refused)
  }
  const [first] = addresses
  if (first === undefined) {
    throw new Error(`${host} has no address`)
  }
  return first
}

/** How long a save waits for a name to resolve before it lets the proxy decide at connect. */
const SAVE_LOOKUP_MS = 2000

/**
 * Why an allowlist entry may not be added: its name or address alone, or a name that resolves to
 * an address on the hard refuse list now. A pattern or a name that does not resolve in time is
 * left to the proxy, which checks every connection.
 */
export async function entryMachineRefusal(entry: string, lookup: LookupAll = lookupAll): Promise<string | null> {
  const host = entryHost(entry)
  const fixed = machineHostRefusal(host)
  if (fixed !== null || isHostPattern(host) || ipLiteral(host) !== null) {
    return fixed
  }
  let timer: NodeJS.Timeout | undefined
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(resolve, SAVE_LOOKUP_MS, null)
  })
  try {
    const answer = await Promise.race([lookup(host).catch(() => null), late])
    return answer !== null && firstRefused(answer.map((each) => each.address)) !== null ? MACHINE_REFUSAL : null
  } finally {
    clearTimeout(timer)
  }
}

/** The first of the entries no agent may reach, named with the reason; null when none is. */
export async function entriesMachineRefusal(
  entries: readonly string[],
  lookup: LookupAll = lookupAll,
): Promise<string | null> {
  const reasons = await Promise.all(entries.map(async (entry) => entryMachineRefusal(entry, lookup)))
  const index = reasons.findIndex((reason) => reason !== null)
  return index < 0 ? null : `${entries[index] ?? ''}: ${reasons[index] ?? ''}`
}
