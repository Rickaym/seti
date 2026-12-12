import { DATABASE_URL, REDIS_URL } from './config.js'
import { within, type Check } from './doctor.js'
import { connect } from './pg.js'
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

async function hostNetworkAgents(): Promise<number> {
  const pool = connect(DATABASE_URL, 1)
  try {
    return await within(5000, doctorProbes.hostNetworkAgents(pool))
  } catch {
    return 0
  } finally {
    await pool.end({ timeout: 1 })
  }
}

/**
 * What agents on Host network share with this machine, while any has it on: an answering cloud
 * metadata address, and PostgreSQL or Redis on loopback TCP. Nothing is asked of either service.
 */
export async function hostNetworkChecks(): Promise<Check[]> {
  const agents = await hostNetworkAgents()
  if (agents === 0) {
    return []
  }
  const who = agents === 1 ? 'the agent on Host network' : `the ${String(agents)} agents on Host network`
  const cloud: Check = (await metadataAnswers())
    ? {
        section: SECTION,
        state: 'warn',
        label: `the cloud metadata address answers, so ${who} can use this machine's cloud identity`,
        fix: 'block 169.254.169.254 and fd00:ec2::254 for the Seti user with a host firewall rule',
      }
    : { section: SECTION, state: 'ok', label: 'no cloud metadata address answers on this machine' }
  return [cloud, ...(await serviceChecks(who))]
}
