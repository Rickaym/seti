import { defineMod, type ServerModApi } from '@seti/mod-api'
import { demoMusic, demoProvider } from './demo.js'
import { leftIds, markLeft } from './left.js'
import { presenceOf, sourceStatus, type Presence, type Provider, type SourceStatus } from './presence.js'
import { readingsCache } from './readings.js'
import { candidatesOf, savePick, storedPick, withOwnAnswers, type SelfCandidate, type SelfPick } from './self.js'
import manifest from './seti-mod.json' with { type: 'json' }
import { listeningReader, SPOTIFY, spotifySource, type ListeningReader } from './spotify.js'
import { wisprProvider } from './wispr.js'

const DAY_MAX_MS = 26 * 3_600_000
const ID_MAX = 300
const COVER_ID = /^[a-z0-9]{1,16}-\d{1,9}$/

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
  const music = musicReader(api)
  const offered = (): Provider[] => [api.env('DEMO') === '1' ? demo : wispr]
  const chosen = async () => {
    const settings = await api.settings.get()
    return offered().filter((provider) => settings[provider.id] === true)
  }
  const readAll = async (now: number) =>
    Promise.all((await chosen()).map(async (provider) => ({ provider, reading: await read(provider, now) })))
  /** The user's pick while Wispr Flow is on; with it off, the pick is forgotten. */
  const pickNow = async (): Promise<SelfPick> => {
    const pick = await storedPick(api.storage)
    if ((await api.settings.get()).wispr === true || pick === null) {
      return pick
    }
    await savePick(api.storage, null)
    await api.audit('self', 'Forgot which attendee is you, since Wispr Flow is off')
    return null
  }
  return {
    presence: async (now: number, day: { start: number; end: number }): Promise<Presence> => {
      const readings = await readAll(now)
      const pick = await pickNow()
      const own = await Promise.all(
        readings.map(async ({ provider, reading }) => ({ provider, reading: await withOwnAnswers(reading, pick) })),
      )
      const items = own.flatMap(({ reading }) => reading.items)
      return presenceOf(own, now, day, await leftIds(api.storage, items, now))
    },
    /** The pick and its name; the names to pick from only when the user opens the list. */
    self: async (now: number, withNames: boolean): Promise<SelfAnswer> => {
      const pick = await pickNow()
      const readings = await readAll(now)
      const candidates = await candidatesOf(readings.map(({ reading }) => reading))
      const picked = pick !== null && 'hash' in pick ? pick.hash : null
      return {
        picked,
        picked_name: candidates.find((one) => one.id === picked)?.name ?? null,
        none: pick !== null && 'none' in pick,
        ...(withNames ? { candidates } : {}),
      }
    },
    sources: async (now: number): Promise<SourceStatus[]> => {
      await pickNow()
      const on = new Map((await readAll(now)).map(({ provider, reading }) => [provider.id, reading]))
      return offered().map((provider) => sourceStatus(provider, on.get(provider.id) ?? null, now))
    },
    music,
    current: async (now: number, id: string) => {
      const items = (await readAll(now)).flatMap(({ reading }) => reading.items)
      return items.find((item) => item.id === id && Date.parse(item.started) <= now && now < Date.parse(item.ends))
    },
  }
}

/** What plays on Spotify, or made-up tracks under `SETI_RICH_STATUS_DEMO=1`, never both. */
function musicReader(api: ServerModApi): ListeningReader {
  return listeningReader(api.env('DEMO') === '1' ? demoMusic() : spotifySource(api.oauth))
}

/** Whether Spotify may be read now: the user's switch is on and Seti holds a sign-in it would use. */
async function musicOn(api: ServerModApi): Promise<boolean> {
  const on = (await api.settings.get()).spotify === true
  return on && (api.env('DEMO') === '1' || (await api.oauth.connected(SPOTIFY)))
}

/**
 * What plays now while the user's Spotify switch is on and Seti holds a sign-in it would use,
 * and while it plays, how long until Seti reads again, so the view asks just then. Once the
 * switch is off or the user disconnects, it forgets what it read at once.
 */
async function listeningNow(api: ServerModApi, music: ListeningReader, now: number) {
  if (!(await musicOn(api))) {
    music.forget()
    return { listening: null, next_in_ms: null }
  }
  const listening = await music.listening(now)
  return { listening, next_in_ms: listening?.playing === true ? music.nextIn(now) : null }
}

/** The cover the id names as an image the page draws, while it is still what plays. */
async function coverNow(api: ServerModApi, music: ListeningReader, id: unknown) {
  if (typeof id !== 'string' || !COVER_ID.test(id) || !(await musicOn(api))) {
    return null
  }
  const image = await music.cover(id)
  return image === null ? null : `data:${image.type};base64,${image.base64}`
}

/** What the You row reads: the pick, the name it stands for now, and the list when asked. */
interface SelfAnswer {
  picked: string | null
  picked_name: string | null
  none: boolean
  candidates?: SelfCandidate[]
}

type PickAsk = { kind: 'id'; id: string } | { kind: 'none' } | { kind: 'clear' }

/** What a pick asks for: an attendee by the hash the list gave, none of them, or to forget. */
function pickAsked(body: unknown): PickAsk | null {
  const asked = typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {}
  if (asked.none === true) {
    return { kind: 'none' }
  }
  if (asked.clear === true) {
    return { kind: 'clear' }
  }
  return typeof asked.id === 'string' && /^[0-9a-f]{64}$/.test(asked.id) ? { kind: 'id', id: asked.id } : null
}

/** What a pick stores: the attendee's hash, that none is the user, or nothing. */
function pickOf(asked: PickAsk): SelfPick {
  if (asked.kind === 'id') {
    return { hash: asked.id }
  }
  return asked.kind === 'none' ? { none: true } : null
}

const PICK_AUDIT = {
  id: 'Identified which attendee is you',
  none: 'Noted that none of the attendees is you',
  clear: 'Forgot which attendee is you',
} as const

const idOf = (body: unknown) => {
  const id = typeof body === 'object' && body !== null ? (body as { id?: unknown }).id : undefined
  return typeof id === 'string' && id.length > 0 && id.length <= ID_MAX ? id : null
}

/**
 * Shows your day from your calendar and what you listen to, to you alone: Seti refuses the EA and
 * agents on every route (`userOnly`), and events and tracks live in memory, never in storage.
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
    api.route('GET', '/listening', async () => ({ body: await listeningNow(api, day.music, Date.now()) }))
    api.route('GET', '/cover', async ({ query }) => {
      const cover = await coverNow(api, day.music, query.id)
      return cover === null ? { status: 404, body: 'No cover for that id plays now' } : { body: { cover } }
    })
    api.route('GET', '/sources', async () => {
      const spotify = (await api.settings.get()).spotify === true
      return { body: { sources: [...(await day.sources(Date.now())), day.music.status(spotify)] } }
    })
    api.route('GET', '/self', async ({ query }) => ({ body: await day.self(Date.now(), query.names === '1') }))
    api.route('POST', '/self', async ({ body }) => {
      const asked = pickAsked(body)
      if (asked === null) {
        return { status: 400, body: 'Send the id of one listed name, none: true or clear: true' }
      }
      if (asked.kind === 'id') {
        const { candidates = [] } = await day.self(Date.now(), true)
        if (!candidates.some((candidate) => candidate.id === asked.id)) {
          return { status: 404, body: 'No listed name has that id' }
        }
      }
      await savePick(api.storage, pickOf(asked))
      await api.audit('self', PICK_AUDIT[asked.kind])
      return { body: await day.self(Date.now(), false) }
    })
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
