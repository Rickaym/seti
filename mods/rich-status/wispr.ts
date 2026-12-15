import type { ModMcpApi } from '@seti/mod-api'
import type { Provider, ProviderResult } from './presence.js'
import { eventsOf } from './wispr-events.js'

/** Wispr Flow's id in Seti's connector list, the one server the mod's grant names. */
export const WISPR_SERVER = 'wispr-flow'

const MIN = 60_000
const HOUR = 60 * MIN

export const NOT_OFFERED = 'Wispr Flow does not offer a readable calendar tool'
export const NOT_READ = 'Wispr Flow could not be read'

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

const statusOf = (e: unknown) =>
  typeof e === 'object' && e !== null && typeof (e as { status?: unknown }).status === 'number'
    ? (e as { status: number }).status
    : null

/** Why a read failed, in plain words, from the status Seti refused it with. */
const failure = (status: number | null): ProviderResult => ({
  ok: false,
  error: status === 409 ? `${NOT_READ}; sign in to it in Settings, MCP servers` : NOT_READ,
})

/**
 * Your meetings through your own sign-in to Wispr Flow, read at most every three minutes. A tool
 * Seti refuses as unlisted or not read-only is skipped for an hour.
 */
export function wisprProvider(mcp: ModMcpApi): Provider {
  const skipped = new Map<string, number>()
  return {
    id: 'wispr',
    label: 'Wispr Flow',
    refreshMs: 3 * MIN,
    read: async (now) => {
      const at = now.getTime()
      for (const { tool, args, upcomingOnly } of CANDIDATES) {
        if ((skipped.get(tool) ?? 0) > at) {
          continue
        }
        try {
          return { ok: true, events: eventsOf(await mcp.call(WISPR_SERVER, tool, args(at))), upcomingOnly }
        } catch (e) {
          const status = statusOf(e)
          if (status !== 403 && status !== 404) {
            return failure(status)
          }
          skipped.set(tool, at + HOUR)
        }
      }
      return { ok: false, error: NOT_OFFERED }
    },
  }
}
