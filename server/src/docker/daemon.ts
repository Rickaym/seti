import http from 'node:http'
import { isRecord } from '@seti/shared'

/** The label Seti puts on every Docker object an agent makes, set to the agent's task id. */
export const OWNER_LABEL = 'seti.task'

const DEFAULT_SOCKET = '/var/run/docker.sock'
const LOOKUP_TIMEOUT_MS = 10_000
const LOOKUP_MAX_BYTES = 8 * 1024 * 1024

/** The host's Docker socket: a unix DOCKER_HOST in Seti's environment, else Docker's default path. */
export function daemonSocket(env: Readonly<Record<string, string | undefined>> = process.env): string {
  const host = env.DOCKER_HOST ?? ''
  return host.startsWith('unix://') && host.length > 'unix://'.length ? host.slice('unix://'.length) : DEFAULT_SOCKET
}

export interface DaemonAnswer {
  status: number
  body: unknown
}

/** One JSON call to the daemon from Seti itself, never on an agent's behalf without a check. */
export async function daemonCall(
  method: string,
  path: string,
  body?: unknown,
  socket = daemonSocket(),
): Promise<DaemonAnswer> {
  const payload = body === undefined ? undefined : Buffer.from(JSON.stringify(body))
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        socketPath: socket,
        method,
        path,
        timeout: LOOKUP_TIMEOUT_MS,
        headers: payload === undefined ? {} : { 'content-type': 'application/json', 'content-length': payload.length },
      },
      (res) => {
        const chunks: Buffer[] = []
        let size = 0
        res.on('data', (chunk: Buffer) => {
          size += chunk.length
          if (size > LOOKUP_MAX_BYTES) {
            req.destroy(new Error('The Docker daemon answered with too much'))
            return
          }
          chunks.push(chunk)
        })
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8')
          resolve({ status: res.statusCode ?? 500, body: parseJson(text) })
        })
      },
    )
    req.on('timeout', () => req.destroy(new Error('The Docker daemon did not answer in time')))
    req.on('error', reject)
    req.end(payload)
  })
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown
  } catch {
    return text
  }
}

/** The labels of an inspected object: a container's or image's `Config.Labels`, else `Labels`. */
export function labelsOf(inspected: unknown): Record<string, unknown> {
  if (!isRecord(inspected)) {
    return {}
  }
  const config = isRecord(inspected.Config) ? inspected.Config : null
  const labels = config === null ? inspected.Labels : config.Labels
  return isRecord(labels) ? labels : {}
}

export const ownedBy = (inspected: unknown, taskId: string) => labelsOf(inspected)[OWNER_LABEL] === taskId

const PING_TTL_MS = 30_000
let ping: { at: number; socket: string; up: Promise<boolean> } | null = null

/** Whether the host's Docker daemon answers, asked at most every 30 seconds. */
export async function daemonReachable(socket = daemonSocket()): Promise<boolean> {
  if (ping !== null && ping.socket === socket && Date.now() - ping.at < PING_TTL_MS) {
    return ping.up
  }
  const up = daemonCall('GET', '/_ping', undefined, socket).then(
    (answer) => answer.status === 200,
    () => false,
  )
  ping = { at: Date.now(), socket, up }
  return up
}
