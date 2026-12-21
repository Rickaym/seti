import { DEFAULT_PROFILE_ID, type AccountLimit, type UsageWindow } from '@seti/shared'
import { z } from 'zod'
import { planLabel, maskEmail } from './account-limits.js'
import { accountToken, readCodexLimits } from './codex-account.js'
import { activeCodexLogin, loginNames } from './codex-logins.js'
import { codexSettings } from './store/codex-settings.js'

const quota = z.object({
  usedPercent: z.number().min(0),
  windowDurationMins: z.number().positive().nullish(),
  resetsAt: z.number().min(0).max(8640000000000).nullish(),
})
const bucket = z.object({
  primary: quota.nullish(),
  secondary: quota.nullish(),
  planType: z.string().max(64).nullish(),
})
const result = z.object({ rateLimits: bucket, rateLimitsByLimitId: z.record(z.string(), bucket).nullish() })

function period(minutes: number | null | undefined, fallback: string) {
  if (minutes === null || minutes === undefined) {
    return fallback
  }
  if (minutes === 10080) {
    return 'Weekly'
  }
  if (minutes === 1440) {
    return 'Daily'
  }
  return minutes % 60 === 0 ? `${String(minutes / 60)}h` : `${String(minutes)}m`
}

/** The legacy summary repeats the Codex bucket. Other metered buckets have their own windows. */
export function codexUsage(raw: unknown) {
  const { rateLimits, rateLimitsByLimitId } = result.parse(raw)
  const buckets = { codex: rateLimits, ...rateLimitsByLimitId }
  const windows: UsageWindow[] = []
  for (const [key, limit] of Object.entries(buckets)) {
    for (const slot of ['primary', 'secondary'] as const) {
      const window = limit[slot]
      if (window === null || window === undefined) {
        continue
      }
      const label = period(window.windowDurationMins, slot === 'primary' ? 'Primary' : 'Secondary')
      windows.push({
        key: `${key}:${slot}`,
        label: key === 'codex' ? label : `${key} ${label}`,
        utilization: window.usedPercent,
        resets_at:
          window.resetsAt === null || window.resetsAt === undefined
            ? null
            : new Date(window.resetsAt * 1000).toISOString(),
      })
    }
  }
  return { windows, plan: planLabel(rateLimits.planType ?? null), read_at: new Date().toISOString() }
}

type Usage = ReturnType<typeof codexUsage>
interface Cached {
  usage: Usage | null
  retry: number
  failures: number
  pending?: Promise<void>
}
const cache = new Map<string, Cached>()
const unread = 'Codex did not return plan limits. Check the ChatGPT login and refresh.'

async function read(key: string, refresh: boolean, load: () => Promise<unknown>) {
  const entry: Cached = cache.get(key) ?? { usage: null, retry: 0, failures: 0 }
  cache.set(key, entry)
  if (refresh && entry.pending === undefined && Date.now() >= entry.retry) {
    entry.pending = load()
      .then((raw) => {
        entry.usage = codexUsage(raw)
        entry.failures = 0
        entry.retry = Date.now() + 30000
      })
      .catch(() => {
        entry.failures += 1
        entry.retry = Date.now() + Math.min(300000 * 2 ** (entry.failures - 1), 3600000)
      })
      .finally(() => {
        delete entry.pending
      })
  }
  await entry.pending
  return entry
}

/** Read the saved logins' plan limits without changing the selected account. */
export async function codexLimits(refresh: boolean): Promise<AccountLimit[]> {
  const settings = await codexSettings.get()
  if (!settings.enabled || settings.program !== null) {
    return []
  }
  const active = await activeCodexLogin(DEFAULT_PROFILE_ID)
  const logins = await loginNames()
  const rows = logins.map(({ id, name }) => ({ id, name, key: `chatgpt:${id}` }))
  for (const key of cache.keys()) {
    if (!rows.some((row) => row.key === key)) {
      cache.delete(key)
    }
  }
  return Promise.all(
    rows.map(async ({ id, name, key }): Promise<AccountLimit> => {
      const { usage, failures } = await read(key, refresh, async () => {
        const tokens = await accountToken(DEFAULT_PROFILE_ID, id)
        if (tokens === null) {
          throw new Error('No login')
        }
        return readCodexLimits(tokens)
      })
      const windows = usage?.windows ?? []
      const stale = failures > 0
      const source = stale ? 'kept' : 'usage_api'
      const note = stale ? 'Showing the last successful Codex reading.' : null
      return {
        key,
        runtime: 'codex',
        label: name.includes('@') ? maskEmail(name) : name,
        detail: usage?.plan ?? 'ChatGPT',
        in_use: id === active,
        login_id: id,
        windows,
        source: usage === null ? null : source,
        read_at: usage?.read_at ?? null,
        note: windows.length === 0 ? unread : note,
        agents: [],
        agent_count: 0,
      }
    }),
  )
}
