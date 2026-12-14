import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'

/** A host and port to try a TCP connection to; nothing is sent once it connects. */
export interface TcpTarget {
  host: string
  port: number
}

/** The cloud metadata addresses on HTTP: the common one, the IPv6 ones, AWS's containers'. */
export const METADATA: readonly TcpTarget[] = [
  // eslint-disable-next-line sonarjs/no-hardcoded-ip -- the clouds fix this address
  { host: '169.254.169.254', port: 80 },
  // eslint-disable-next-line sonarjs/no-hardcoded-ip -- AWS fixes this address
  { host: 'fd00:ec2::254', port: 80 },
  // eslint-disable-next-line sonarjs/no-hardcoded-ip -- GCP fixes this address
  { host: 'fd20:ce::254', port: 80 },
  // eslint-disable-next-line sonarjs/no-hardcoded-ip -- Alibaba Cloud fixes this address
  { host: '100.100.100.200', port: 80 },
  // eslint-disable-next-line sonarjs/no-hardcoded-ip -- AWS fixes this container address
  { host: '169.254.170.2', port: 80 },
  // eslint-disable-next-line sonarjs/no-hardcoded-ip -- AWS fixes this container address
  { host: '169.254.170.23', port: 80 },
  // eslint-disable-next-line sonarjs/no-hardcoded-ip -- AWS fixes this container address
  { host: 'fd00:ec2::23', port: 80 },
]

const PROBE_MS = 500

/** A connection opened, was refused or failed at once, or neither within the timeout. */
type Probe = 'open' | 'closed' | 'timeout'

/** Tries a TCP connection to the target and closes it at once; nothing is sent. */
export async function tcpProbe(target: TcpTarget, timeoutMs = PROBE_MS): Promise<Probe> {
  return new Promise((resolve) => {
    const socket = net.connect({ host: target.host, port: target.port })
    const done = (probe: Probe) => {
      socket.destroy()
      resolve(probe)
    }
    socket.setTimeout(timeoutMs, () => {
      done('timeout')
    })
    socket.once('connect', () => {
      done('open')
    })
    socket.once('error', () => {
      done('closed')
    })
  })
}

/** Whether a TCP connection to the target opens within the timeout. */
export const tcpAnswers = async (target: TcpTarget, timeoutMs = PROBE_MS): Promise<boolean> =>
  (await tcpProbe(target, timeoutMs)) === 'open'

const DMI_DIR = '/sys/class/dmi/id'
const DMI_FILES = ['sys_vendor', 'board_vendor', 'product_name', 'chassis_asset_tag']
const CLOUD_VENDORS =
  /amazon|google|microsoft corporation|alibaba|digitalocean|oraclecloud|hetzner|tencent|huawei|openstack|scaleway|linode|akamai|vultr|exoscale/i

/** Whether the firmware names a cloud vendor, which needs no network to read. */
function firmwareNamesCloud(): boolean {
  return DMI_FILES.some((name) => {
    try {
      return CLOUD_VENDORS.test(fs.readFileSync(path.join(DMI_DIR, name), 'utf8'))
    } catch {
      return false
    }
  })
}

/** A test names the addresses to probe as `host:port,host:port`, and the firmware is not read. */
function testTargets(): readonly TcpTarget[] | null {
  const named = process.env.SETI_TEST_METADATA
  if (named === undefined) {
    return null
  }
  return named
    .split(',')
    .filter((entry) => entry !== '')
    .map((entry) => {
      const at = entry.lastIndexOf(':')
      return { host: entry.slice(0, at), port: Number(entry.slice(at + 1)) }
    })
}

/** How sure Seti is that this machine has a cloud identity: no sign, only a timeout, or plainly. */
export type CloudSign = 'none' | 'weak' | 'strong'

/**
 * Whether this machine may have a cloud identity a process on its network can use: plainly when
 * its firmware names a cloud vendor or a metadata address opens a connection, weakly when one
 * neither opens nor refuses in time. Only a connection is tried; no credential is asked for or
 * kept.
 */
export async function cloudSign(): Promise<CloudSign> {
  const named = testTargets()
  if (named === null && firmwareNamesCloud()) {
    return 'strong'
  }
  const probes = await Promise.all((named ?? METADATA).map(async (target) => tcpProbe(target)))
  if (probes.includes('open')) {
    return 'strong'
  }
  return probes.includes('timeout') ? 'weak' : 'none'
}

/** Whether this machine may have a cloud identity at all. */
export const metadataAnswers = async (): Promise<boolean> => (await cloudSign()) !== 'none'
