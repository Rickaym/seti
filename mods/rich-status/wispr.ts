import type { ModMcpApi, ModMcpRefusal } from '@seti/mod-api'
import type { Provider, ProviderResult } from './presence.js'
import { eventsOf } from './wispr-events.js'

/** Wispr Flow's id in Seti's connector list, the one server the mod's grant names. */
export const WISPR_SERVER = 'wispr-flow'

const MIN = 60_000
const HOUR = 60 * MIN

export const NOT_OFFERED = 'Wispr Flow does not offer a calendar tool'
export const NOT_READ_ONLY = "Wispr Flow's calendar tools are not marked read-only"
export const NOT_READ = 'Wispr Flow could not be read; Seti tries again in a few minutes'

/** Each refusal in plain words with the next step, for the source's row. */
export const REASONS: Readonly<Partial<Record<ModMcpRefusal, string>>> = {
  'not-added': 'Wispr Flow is not added in Settings, MCP servers',
  'signed-out': 'Sign in to Wispr Flow in Settings, MCP servers',
  'not-granted': 'Allow Rich status to read Wispr Flow on its page in Settings, Mods',
  timeout: 'Wispr Flow did not answer in time; Seti tries again in a few minutes',
  unreachable: 'Seti could not reach Wispr Flow; it tries again in a few minutes',
  'too-often': 'Wispr Flow was read too often; Seti tries again in a few minutes',
  'too-large': "Wispr Flow's answer is over Seti's read limit",
  asks: 'Wispr Flow asked a question before the read, which Seti never answers for a mod',
}

/**
 * The tools that list the day, best first: a search over the day holds the meeting in progress,
 * while upcoming meetings may start only after now. Seti calls one only when the server's own
 * listing marks it read-only and not destructive, and refuses it with 403 or 404 otherwise.
 */
const CANDIDATES: readonly {
  tool: string
  args: (now: number) => Record<string, unknown>
  upcomingOnly: boolean
}[] = [
  {
    tool: 'search_calendar_events',
    args: (now) => ({
      since: new Date(now - 24 * HOUR).toISOString(),
      until: new Date(now + 24 * HOUR).toISOString(),
      limit: 100,
    }),
    upcomingOnly: false,
  },
  { tool: 'list_upcoming_meetings', args: () => ({ window_hours: 24, limit: 50 }), upcomingOnly: true },
]

const reasonOf = (e: unknown): ModMcpRefusal | null => {
  const reason = typeof e === 'object' && e !== null ? (e as { reason?: unknown }).reason : undefined
  return typeof reason === 'string' ? (reason as ModMcpRefusal) : null
}

/** Why a read failed, in plain words, from the reason Seti refused it with. */
const failure = (reason: ModMcpRefusal | null): ProviderResult => ({
  ok: false,
  error: (reason === null ? undefined : REASONS[reason]) ?? NOT_READ,
})

/**
 * Your meetings through your own sign-in to Wispr Flow, read at most every three minutes. A tool
 * Seti refuses as unlisted or not read-only is skipped for an hour.
 */
export function wisprProvider(mcp: ModMcpApi): Provider {
  const skipped = new Map<string, { until: number; reason: ModMcpRefusal }>()
  return {
    id: 'wispr',
    label: 'Wispr Flow',
    refreshMs: 3 * MIN,
    read: async (now) => {
      const at = now.getTime()
      for (const { tool, args, upcomingOnly } of CANDIDATES) {
        if ((skipped.get(tool)?.until ?? 0) > at) {
          continue
        }
        try {
          return { ok: true, events: eventsOf(await mcp.call(WISPR_SERVER, tool, args(at))), upcomingOnly }
        } catch (e) {
          const reason = reasonOf(e)
          if (reason !== 'not-listed' && reason !== 'not-read-only') {
            return failure(reason)
          }
          skipped.set(tool, { until: at + HOUR, reason })
        }
      }
      const marked = [...skipped.values()].some((skip) => skip.until > at && skip.reason === 'not-read-only')
      return { ok: false, error: marked ? NOT_READ_ONLY : NOT_OFFERED }
    },
  }
}
