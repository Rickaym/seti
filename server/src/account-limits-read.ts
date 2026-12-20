import { CLAUDE_TOKEN_ACCOUNT, type AccountLimits, type AccountStatus, type PlanUsage } from '@seti/shared'
import { claudeAccounts, hostAccountKey, keyAccounts, limitAgents } from './account-limits-sources.js'
import { buildAccountLimits, type LimitInputs, type LimitReading } from './account-limits.js'
import { NO_PLAN_LIMITS } from './account-usage.js'
import { accountStatus, eventsByLogin, streamWindows, type EventsByLogin } from './account.js'
import { codexLimits } from './codex-limits.js'
import { errorText } from './error-text.js'
import { redactSecrets } from './scrub.js'
import { accountReadings, type StoredReading } from './store/account-readings.js'

/** A Refresh this soon after the last read shows that read instead of asking again. */
const REFRESH_FLOOR_MS = 30_000
const BACKOFF_FIRST_MS = 5 * 60_000
const BACKOFF_MAX_MS = 60 * 60_000

/** A read that should have given windows and did not: not a signed-out login or an API key. */
export function readFailed(status: AccountStatus): boolean {
  if (status.health.state === 'logged_out' || status.health.state === 'api_key') {
    return false
  }
  return status.account === null || (status.usage_note !== null && status.usage_note !== NO_PLAN_LIMITS)
}

export interface LimitsClock {
  checked_at: string | null
  retry_at: string | null
}

/**
 * Asks the provider at most once per floor, and after a failed read backs off, doubling from five
 * minutes to an hour; inside either, a refresh shows the last read.
 */
export function createLimitsGate(read: (refresh: boolean) => Promise<AccountStatus>, now: () => number = Date.now) {
  let checkedAt: number | null = null
  let failures = 0
  let retryAt: number | null = null

  const status = async (refresh: boolean): Promise<AccountStatus> => {
    const at = now()
    const held = (retryAt !== null && at < retryAt) || (checkedAt !== null && at - checkedAt < REFRESH_FLOOR_MS)
    if (!refresh || held) {
      return read(false)
    }
    const fresh = await read(true)
    checkedAt = at
    failures = readFailed(fresh) ? failures + 1 : 0
    retryAt = failures === 0 ? null : at + Math.min(BACKOFF_FIRST_MS * 2 ** (failures - 1), BACKOFF_MAX_MS)
    return fresh
  }

  const iso = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString())
  return { status, clock: (): LimitsClock => ({ checked_at: iso(checkedAt), retry_at: iso(retryAt) }) }
}

const toReading = (usage: PlanUsage): LimitReading => ({
  windows: usage.windows,
  source: usage.source,
  read_at: usage.observed_at,
})

function tokenReading(events: EventsByLogin): LimitReading | null {
  const [newest] = events.token
  const windows = streamWindows(events.token)
  return newest === undefined || windows.length === 0 ? null : { windows, source: 'task_stream', read_at: newest.at }
}

/** Keeps each new reading so the account shows it once it is no longer read live. */
function createKeeper(store: Pick<typeof accountReadings, 'save'>) {
  const saved = new Map<string, string>()
  return async (key: string, reading: LimitReading | null): Promise<void> => {
    if (reading === null || saved.get(key) === reading.read_at) {
      return
    }
    await store.save({ key, ...reading })
    saved.set(key, reading.read_at)
  }
}

const keep = createKeeper(accountReadings)
const gate = createLimitsGate(async (refresh) => accountStatus({ refresh }))

const noteOf = (status: AccountStatus): string | null => {
  const note = status.usage_note ?? (status.health.state === 'ok' ? null : status.health.message)
  return note === null ? null : redactSecrets(note)
}

async function inputs(status: AccountStatus, refresh: boolean): Promise<LimitInputs> {
  const hostKey = hostAccountKey()
  const events = await eventsByLogin()
  const host = status.usage === null ? null : toReading(status.usage)
  const token = events.tokenSince === null ? null : { reading: tokenReading(events) }
  if (hostKey !== null) {
    await keep(hostKey, host)
  }
  await keep(CLAUDE_TOKEN_ACCOUNT, token?.reading ?? null)
  const codex = await codexLimits(refresh)
  const [logins, keyed, agents, stored] = await Promise.all([
    claudeAccounts(status, hostKey),
    keyAccounts(),
    limitAgents(hostKey, events.tokenSince, codex),
    accountReadings.list(),
  ])
  const kept = new Map(stored.map(({ key, ...reading }: StoredReading) => [key, reading]))
  return { codex, logins, host: { reading: host, note: noteOf(status) }, token, keyed, kept, agents }
}

/** Every account agents sign in with and its limits; `refresh` asks the providers again. */
export async function accountLimits(options: { refresh: boolean }): Promise<AccountLimits> {
  const status = await gate.status(options.refresh)
  return { accounts: buildAccountLimits(await inputs(status, options.refresh)), ...gate.clock() }
}

/** The scheduled read, which keeps the reading too; a failure is logged without its detail. */
export function refreshAccountLimits(): void {
  accountLimits({ refresh: true }).catch((e: unknown) => {
    process.stderr.write(`account limits: the scheduled read failed: ${redactSecrets(errorText(e))}\n`)
  })
}
