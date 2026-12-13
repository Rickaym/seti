import { DATABASE_URL, REDIS_URL } from './config.js'
import { within, type Check } from './doctor.js'
import { connect } from './pg.js'
import { hostNetworkUnavailable } from './sandbox-landlock.js'
import { doctorProbes } from './store/doctor.js'
import { metadataAnswers, tcpAnswers, type TcpTarget } from './tcp-answers.js'

const SECTION = 'Host network'
const LOOPBACK = new Set(['localhost', '127.0.0.1', '::1', '[::1]'])

/** A loopback TCP address a URL names, or null for a socket path or another host. */
function loopbackTcp(url: string, port: number): TcpTarget | null {
  if (!URL.canParse(url)) {
    return null
  }
  const parsed = new URL(url)
  if (!LOOPBACK.has(parsed.hostname) || parsed.searchParams.has('host')) {
    return null
  }
  return { host: parsed.hostname.replace(/^\[|\]$/g, ''), port: parsed.port === '' ? port : Number(parsed.port) }
}

/** The configured address, if it is TCP on loopback, and the service's default one. */
function targets(url: string, port: number): TcpTarget[] {
  const named = loopbackTcp(url, port)
  const all = [{ host: '127.0.0.1', port }, ...(named === null ? [] : [named])]
  return all.filter((each, i) => all.findIndex((other) => other.host === each.host && other.port === each.port) === i)
}

async function firstAnswering(list: readonly TcpTarget[]): Promise<TcpTarget | null> {
  for (const target of list) {
    if (await tcpAnswers(target)) {
      return target
    }
  }
  return null
}

const at = (target: TcpTarget) => `${target.host}:${String(target.port)}`

async function serviceChecks(who: string): Promise<Check[]> {
  const checks: Check[] = []
  const postgres = await firstAnswering(targets(DATABASE_URL, 5432))
  if (postgres !== null) {
    const label = `PostgreSQL answers on ${at(postgres)}: ${who} can connect, without a password where pg_hba.conf trusts local TCP`
    const fix = "require scram-sha-256 on pg_hba.conf's host lines, or set listen_addresses = '' for the socket only"
    checks.push({ section: SECTION, state: 'warn', label, fix })
  }
  const redis = REDIS_URL === 'off' || REDIS_URL.startsWith('/') ? [] : targets(REDIS_URL, 6379)
  const cache = await firstAnswering(redis.length === 0 ? [{ host: '127.0.0.1', port: 6379 }] : redis)
  if (cache !== null) {
    const label = `Redis answers on ${at(cache)}: ${who} can connect, without a password unless Redis requires one`
    const fix = 'run Redis on a Unix socket only (scripts/install.sh --with-redis), or set requirepass'
    checks.push({ section: SECTION, state: 'warn', label, fix })
  }
  return checks
}

async function hostNetworkAgents(): Promise<string[]> {
  const pool = connect(DATABASE_URL, 1)
  try {
    return await within(5000, doctorProbes.hostNetworkAgents(pool))
  } catch {
    return []
  } finally {
    await pool.end({ timeout: 1 })
  }
}

const LISTED = 5

/** The agents by title, the first few and a count of the rest. */
function listed(titles: readonly string[]): string {
  const shown = titles.slice(0, LISTED).map((title) => `"${title}"`)
  const more = titles.length - shown.length
  return more > 0 ? `${shown.join(', ')} and ${String(more)} more` : shown.join(', ')
}

/** Why this install cannot offer Host network, as a line of its own; none while it can. */
async function unavailableChecks(agents: readonly string[]): Promise<Check[]> {
  const missing = await hostNetworkUnavailable()
  if (missing === null) {
    return []
  }
  if (agents.length === 0) {
    return [{ section: SECTION, state: 'info', label: missing }]
  }
  const label = `${missing}; ${listed(agents)} on Host network will not start until then`
  return [{ section: SECTION, state: 'warn', label, fix: 'fix that, or turn Host network off for them' }]
}

/**
 * What agents on Host network share with this machine, while any has it on: a cloud identity they
 * may use, which names them so the user asks each again, and PostgreSQL or Redis on loopback TCP.
 * Nothing is asked of either service. Where the kernel cannot offer Host network, says why.
 */
export async function hostNetworkChecks(): Promise<Check[]> {
  const agents = await hostNetworkAgents()
  const missing = await unavailableChecks(agents)
  if (agents.length === 0) {
    return missing
  }
  const who = agents.length === 1 ? 'the agent on Host network' : `the ${String(agents.length)} agents on Host network`
  const cloud: Check = (await metadataAnswers())
    ? {
        section: SECTION,
        state: 'warn',
        label: `this machine may have a cloud identity, which ${listed(agents)} on Host network can use`,
        fix: 'turn Host network off and on again for each to confirm it, or block the metadata address with a firewall rule',
      }
    : { section: SECTION, state: 'ok', label: 'no cloud metadata address answers on this machine' }
  return [...missing, cloud, ...(await serviceChecks(who))]
}
