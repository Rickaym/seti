import type { EaHealth } from '@seti/shared'
import type { Check } from './doctor.js'
import { EaSocketUnsafe, eaAsk } from './ea-socket.js'

const SECTION = 'Executive Assistant (optional)'
const SAME_PATH = 'give seti.service and seti-ea.service the same SETI_HOME or SETI_EA_SOCKET'
const JOURNAL = 'journalctl --user -u seti-ea.service -n 50'

const check = (state: Check['state'], label: string, fix?: string): Check =>
  fix === undefined ? { section: SECTION, state, label } : { section: SECTION, state, label, fix }

const healthOf = (body: unknown): EaHealth | null =>
  typeof body === 'object' && body !== null && 'ok' in body ? (body as EaHealth) : null

/** The EA's health on its TCP port, which answers that alone and is sent no token. */
async function tcpHealth(eaUrl: string): Promise<EaHealth | null> {
  try {
    const res = await fetch(`${eaUrl}/health`, { signal: AbortSignal.timeout(3000) })
    return res.ok ? healthOf(await res.json()) : null
  } catch {
    return null
  }
}

/**
 * Explains a socket that does not answer from what answers on the TCP port. That answer proves
 * nothing about who sent it, so the line only reports what it says.
 */
function explained(health: EaHealth, socket: string, eaUrl: string): Check {
  const lead = `nothing answers on ${socket}; what answers on ${eaUrl}`
  if (health.provider_socket === undefined) {
    return check('warn', `${lead} names no socket`, 'upgrade the EA with Seti, or see what holds that port (ss -ltnp)')
  }
  if (health.provider_socket !== socket) {
    return check('warn', `${lead} says it listens on ${health.provider_socket ?? 'no socket'}`, SAME_PATH)
  }
  const problem = health.provider_problem ?? 'its socket is not set up'
  return check('warn', `${lead} says: ${problem}`, 'restart seti-ea.service once it is fixed')
}

/** The EA's own health, from its socket, and whether its TCP health port could bind. */
function answered(health: EaHealth, socket: string, eaUrl: string): Check[] {
  const ok = check('ok', `the EA answers on ${socket}`)
  const problem = health.tcp_problem ?? null
  if (problem === null) {
    return [ok]
  }
  return [ok, check('warn', `the EA's health port is not listening: ${problem}`, `ss -ltnp shows what holds ${eaUrl}`)]
}

/**
 * Whether the EA answers on the unix socket Seti reaches it on, asked for its token-less health.
 * When it does not, what answers on the TCP port may explain why.
 */
export async function eaSocketChecks(eaUrl: string, socket: string): Promise<Check[]> {
  try {
    const answer = await eaAsk({ path: socket, token: null }, { method: 'GET', path: '/health', body: null })
    if (answer !== null) {
      const health = healthOf(answer.body)
      return health === null
        ? [check('warn', `the EA answers on ${socket} with status ${String(answer.status)}`, JOURNAL)]
        : answered(health, socket, eaUrl)
    }
  } catch (e) {
    if (e instanceof EaSocketUnsafe) {
      return [check('fail', `Seti sends the EA nothing: ${e.message}`, 'restart seti-ea.service')]
    }
  }
  const health = await tcpHealth(eaUrl)
  return [health === null ? check('info', `the EA does not answer on ${socket}`) : explained(health, socket, eaUrl)]
}
