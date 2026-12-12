import net from 'node:net'

/** A host and port to try a TCP connection to; nothing is sent once it connects. */
export interface TcpTarget {
  host: string
  port: number
}

/** The cloud metadata addresses, IPv4 and AWS's IPv6, on HTTP. */
const METADATA: readonly TcpTarget[] = [
  // eslint-disable-next-line sonarjs/no-hardcoded-ip -- the clouds fix this address
  { host: '169.254.169.254', port: 80 },
  // eslint-disable-next-line sonarjs/no-hardcoded-ip -- AWS fixes this address
  { host: 'fd00:ec2::254', port: 80 },
]

const PROBE_MS = 500

/** Whether a TCP connection to the target opens within the timeout; it closes at once. */
export async function tcpAnswers(target: TcpTarget, timeoutMs = PROBE_MS): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect({ host: target.host, port: target.port })
    const done = (answered: boolean) => {
      socket.destroy()
      resolve(answered)
    }
    socket.setTimeout(timeoutMs, () => {
      done(false)
    })
    socket.once('connect', () => {
      done(true)
    })
    socket.once('error', () => {
      done(false)
    })
  })
}

/** The addresses to probe: the cloud's, or the ones a test names as `host:port,host:port`. */
function metadataTargets(): readonly TcpTarget[] {
  const named = process.env.SETI_TEST_METADATA
  if (named === undefined) {
    return METADATA
  }
  return named
    .split(',')
    .filter((entry) => entry !== '')
    .map((entry) => {
      const at = entry.lastIndexOf(':')
      return { host: entry.slice(0, at), port: Number(entry.slice(at + 1)) }
    })
}

/**
 * Whether this machine's cloud metadata address answers, so a process on its network can use the
 * machine's cloud identity. Only a connection is tried: no credential is asked for or kept.
 */
export async function metadataAnswers(): Promise<boolean> {
  const answers = await Promise.all(metadataTargets().map(async (target) => tcpAnswers(target)))
  return answers.some(Boolean)
}
