import { defineMod, type ModRequest, type ModResponse, type ServerModApi } from '@seti/mod-api'
import { DEMO_TITLE, demoProvider } from './demo.js'
import { leftIds, markLeft } from './left.js'
import { presenceOf, sourceStatus, type Presence, type Provider, type SourceStatus } from './presence.js'
import { readingsCache } from './readings.js'
import manifest from './seti-mod.json' with { type: 'json' }

const DAY_MAX_MS = 26 * 3_600_000
const ID_MAX = 300

/** Your day answers you alone: the EA and agents get 403, whatever they ask for. */
export function userOnly(handle: (request: ModRequest) => Promise<ModResponse>) {
  return async (request: ModRequest): Promise<ModResponse> =>
    request.caller.source === 'user'
      ? handle(request)
      : { status: 403, body: 'Your day is yours alone; the EA and agents see nothing of it' }
}

/** The day the UI shows, from its own time zone: `from` and `to` as instants, at most 26 hours. */
function dayOf(query: Readonly<Record<string, string>>): { start: number; end: number } | null {
  const start = Date.parse(query.from ?? '')
  const end = Date.parse(query.to ?? '')
  return Number.isFinite(start) && Number.isFinite(end) && end > start && end - start <= DAY_MAX_MS
    ? { start, end }
    : null
}

/** The sources this Seti offers: the demo calendar only when the tests' switch is on. */
function offered(api: ServerModApi): Provider[] {
  return api.env('DEMO') === '1' ? [demoProvider(api.env('DEMO_TITLE') ?? DEMO_TITLE)] : []
}

/** The user's day from the sources they turned on, and each offered source's state. */
function dayReader(api: ServerModApi) {
  const read = readingsCache()
  const chosen = async () => {
    const settings = await api.settings.get()
    return offered(api).filter((provider) => settings[provider.id] === true)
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
      return offered(api).map((provider) => sourceStatus(provider, on.get(provider.id) ?? null, now))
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

/** Shows your day from your calendar, to you alone; events live in memory, never in storage. */
export const richStatusServer = defineMod({
  manifest,
  server: (api) => {
    const day = dayReader(api)
    api.route(
      'GET',
      '/presence',
      userOnly(async ({ query }) => {
        const range = dayOf(query)
        return range === null
          ? { status: 400, body: 'Send from and to as the start and end of your day, at most 26 hours apart' }
          : { body: await day.presence(Date.now(), range) }
      }),
    )
    api.route(
      'GET',
      '/sources',
      userOnly(async () => ({ body: { sources: await day.sources(Date.now()) } })),
    )
    api.route(
      'POST',
      '/left',
      userOnly(async ({ body }) => {
        const id = idOf(body)
        const now = Date.now()
        const item = id === null ? undefined : await day.current(now, id)
        if (item === undefined) {
          return { status: 404, body: 'No meeting in progress has that id' }
        }
        await markLeft(api.storage, item, now)
        await api.audit('left', 'Hid a meeting in progress from your status until it ends')
        return { body: { ok: true } }
      }),
    )
  },
})
