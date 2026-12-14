import { defineMod, type ServerModApi } from '@seti/mod-api'
import { demoProvider } from './demo.js'
import { leftIds, markLeft } from './left.js'
import { presenceOf, sourceStatus, type Presence, type Provider, type SourceStatus } from './presence.js'
import { readingsCache } from './readings.js'
import manifest from './seti-mod.json' with { type: 'json' }
import { wisprProvider } from './wispr.js'

const DAY_MAX_MS = 26 * 3_600_000
const ID_MAX = 300

/** The day the UI shows, from its own time zone: `from` and `to` as instants, at most 26 hours. */
function dayOf(query: Readonly<Record<string, string>>): { start: number; end: number } | null {
  const start = Date.parse(query.from ?? '')
  const end = Date.parse(query.to ?? '')
  return Number.isFinite(start) && Number.isFinite(end) && end > start && end - start <= DAY_MAX_MS
    ? { start, end }
    : null
}

/**
 * The user's day from the sources they turned on, and each offered source's state. Under
 * `SETI_RICH_STATUS_DEMO=1` a made-up day replaces Wispr Flow, never mixing with real events.
 */
function dayReader(api: ServerModApi) {
  const read = readingsCache()
  const wispr = wisprProvider(api.mcp)
  const demo = demoProvider()
  const offered = (): Provider[] => [api.env('DEMO') === '1' ? demo : wispr]
  const chosen = async () => {
    const settings = await api.settings.get()
    return offered().filter((provider) => settings[provider.id] === true)
  }
  const readAll = async (now: number) =>
    Promise.all((await chosen()).map(async (provider) => ({ provider, reading: await read(provider, now) })))
  return {
    presence: async (now: number, day: { start: number; end: number }): Promise<Presence> => {
      const readings = await readAll(now)
      const items = readings.flatMap(({ reading }) => reading.items)
      return presenceOf(readings, now, day, await leftIds(api.storage, items, now))
    },
    sources: async (now: number): Promise<SourceStatus[]> => {
      const on = new Map((await readAll(now)).map(({ provider, reading }) => [provider.id, reading]))
      return offered().map((provider) => sourceStatus(provider, on.get(provider.id) ?? null, now))
    },
    current: async (now: number, id: string) => {
      const items = (await readAll(now)).flatMap(({ reading }) => reading.items)
      return items.find((item) => item.id === id && Date.parse(item.started) <= now && now < Date.parse(item.ends))
    },
  }
}

const idOf = (body: unknown) => {
  const id = typeof body === 'object' && body !== null ? (body as { id?: unknown }).id : undefined
  return typeof id === 'string' && id.length > 0 && id.length <= ID_MAX ? id : null
}

/**
 * Shows your day from your calendar to you alone: Seti refuses the EA and agents on every route
 * (`userOnly`), and events live in memory, never in storage.
 */
export const richStatusServer = defineMod({
  manifest,
  server: (api) => {
    const day = dayReader(api)
    api.route('GET', '/presence', async ({ query }) => {
      const range = dayOf(query)
      return range === null
        ? { status: 400, body: 'Send from and to as the start and end of your day, at most 26 hours apart' }
        : { body: await day.presence(Date.now(), range) }
    })
    api.route('GET', '/sources', async () => ({ body: { sources: await day.sources(Date.now()) } }))
    api.route('POST', '/left', async ({ body }) => {
      const id = idOf(body)
      const now = Date.now()
      const item = id === null ? undefined : await day.current(now, id)
      if (item === undefined) {
        return { status: 404, body: 'No meeting in progress has that id' }
      }
      await markLeft(api.storage, item, now)
      await api.audit('left', 'Hid a meeting in progress from your status until it ends')
      return { body: { ok: true } }
    })
  },
})
