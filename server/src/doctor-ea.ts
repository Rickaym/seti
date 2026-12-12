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

/** Why an EA that answers on its TCP port does not answer on the socket Seti reaches it on. */
function elsewhere(health: EaHealth, socket: string): Check {
  if (health.provider_socket === undefined) {
    return check('warn', `the EA answers on its TCP port but not on ${socket}`, 'upgrade the EA with Seti')
  }
  if (health.provider_socket !== socket) {
    const label = `the EA listens on ${health.provider_socket ?? 'no socket'}, but Seti reaches it on ${socket}`
    return check('warn', label, SAME_PATH)
  }
  const problem = health.provider_problem ?? 'its socket is not set up'
  return check('warn', `Seti cannot reach the EA: ${problem}`, 'restart seti-ea.service once it is fixed')
}

/**
 * Whether the EA answers on the unix socket Seti reaches it on, asked for its token-less health.
 * When it does not, the health on its TCP port says whether it listens elsewhere or cannot.
 */
export async function eaSocketChecks(eaUrl: string, socket: string): Promise<Check[]> {
  try {
    const answer = await eaAsk({ path: socket, token: null }, { method: 'GET', path: '/health', body: null })
    if (answer !== null) {
      return healthOf(answer.body) === null
        ? [check('warn', `the EA answers on ${socket} with status ${String(answer.status)}`, JOURNAL)]
        : [check('ok', `the EA answers on ${socket}`)]
    }
  } catch (e) {
    if (e instanceof EaSocketUnsafe) {
      return [check('fail', `Seti sends the EA nothing: ${e.message}`, 'restart seti-ea.service')]
    }
  }
  const health = await tcpHealth(eaUrl)
  return [health === null ? check('info', `the EA does not answer on ${socket}`) : elsewhere(health, socket)]
}
