import { plainLine } from '@seti/mod-api'
import { joinLink, serviceName } from './join.js'

export type PresenceKind = 'meeting' | 'call' | 'focus' | 'away'

/** The user's own answer to an invitation, where the source says which attendee is the user. */
export type Answer = 'accepted' | 'tentative' | 'declined' | 'needs_action'

/**
 * One person on an event as the source lists them: a key that identifies them (their address,
 * else their name), the name to show the user when they pick themselves, and their own answer.
 * It stays in the server's memory and never reaches the page beyond the user's own picker.
 */
export interface Guest {
  key: string
  /** The name the source gives, or null where it gives only an address. */
  name: string | null
  response: Answer | null
  organizer: boolean
}

/** One event as a provider reads it from a calendar; every text in it is the outside world's. */
export interface CalendarEvent {
  id: string
  kind: PresenceKind
  title: string
  location: string | null
  /** UTC instants. */
  start: string
  end: string
  /** Names of the people on it, where the source gives them. */
  attendees: readonly string[]
  /** How many people are on it, when the source counts more than it names. */
  people?: number
  organizer: boolean
  recurring: boolean
  join: string | null
  /** The user's own answer, where the source marks which attendee is the user. */
  response?: Answer | null
  /** The people on it with their answers, for matching the attendee the user picked as theirs. */
  guests?: readonly Guest[]
}

/**
 * What one read of a provider gives: the events around now, or why it failed. `upcomingOnly`
 * marks a read that may leave out an event already under way.
 */
export type ProviderResult =
  { ok: true; events: readonly CalendarEvent[]; upcomingOnly?: boolean } | { ok: false; error: string }

/** A source of the user's day, such as a calendar; `read` answers the events around `now`. */
export interface Provider {
  id: string
  label: string
  /** How long one read serves; a minute unless the source asks to be read less often. */
  refreshMs?: number
  /** A made-up day in place of the real source, which only the operator's environment turns on. */
  demo?: boolean
  read: (now: Date) => Promise<ProviderResult>
}

/** One event as the card and the panel show it, its texts cleaned and its link checked. */
export interface PresenceItem {
  /** `<provider>:<event id>`, unique across sources. */
  id: string
  kind: PresenceKind
  title: string
  /** Where it happens, such as Google Meet or a room; null when the event says nothing. */
  detail: string | null
  started: string
  ends: string
  people: number
  /** At most four. */
  initials: string[]
  flags: { organizer: boolean; recurring: boolean }
  /** The user's own answer; null when unknown, which counts as attending, as before answers. */
  response: Answer | null
  /** An https link on an allowed video service, else null. */
  join: string | null
}

export type SourceState = 'ok' | 'stale' | 'error' | 'off'

export interface SourceStatus {
  id: string
  label: string
  state: SourceState
  synced_at: string | null
  /** One cleaned line, or null. */
  error: string | null
  /** Made-up data stands in for the source. */
  demo: boolean
  /** A short fixed word on how the source stands, such as nothing playing; never outside text. */
  note?: string | null
}

/** The user's day as the UI reads it: what is on now, what comes next, today and the sources. */
export interface Presence {
  now: PresenceItem | null
  next: PresenceItem | null
  agenda: PresenceItem[]
  sources: SourceStatus[]
}

/** The last read of one provider: its cleaned events, when it last worked and its last failure. */
export interface Reading {
  items: readonly PresenceItem[]
  syncedAt: number | null
  error: string | null
  /** Each event's guests by item id, in memory only; never sent to the page. */
  guests?: ReadonlyMap<string, readonly Guest[]>
}

const MIN = 60_000
/** How far ahead an event counts as next. */
const NEXT_WITHIN_MS = 60 * MIN
/** A source that has not worked for this long is stale, and the events it last read expire. */
export const STALE_MS = 15 * MIN
const INITIALS_MAX = 4

/** The first letters of a name's first and last words, such as AK for "Ada King". */
export function initialsOf(name: string): string {
  const words = plainLine(name, 60).match(/\p{L}[\p{L}\p{M}'-]*/gu) ?? []
  const first = words[0]?.[0] ?? ''
  const last = words.length > 1 ? (words[words.length - 1]?.[0] ?? '') : ''
  return `${first}${last}`.toUpperCase()
}

const instant = (text: string) => {
  const ms = Date.parse(text)
  return Number.isFinite(ms) ? ms : null
}

/** An event as the UI may show it, or null when its times do not make sense. */
export function cleanEvent(provider: string, event: CalendarEvent): PresenceItem | null {
  const start = instant(event.start)
  const end = instant(event.end)
  if (start === null || end === null || end <= start) {
    return null
  }
  const join = joinLink(event.join)
  const title = plainLine(event.title, 80)
  const location = event.location === null ? '' : plainLine(event.location, 60)
  return {
    id: `${provider}:${plainLine(event.id, 200)}`,
    kind: event.kind,
    title: title === '' ? 'Busy' : title,
    detail: serviceName(join) ?? (location === '' ? null : location),
    started: new Date(start).toISOString(),
    ends: new Date(end).toISOString(),
    people: Math.max(event.people ?? 0, event.attendees.length),
    initials: event.attendees
      .map(initialsOf)
      .filter((one) => one !== '')
      .slice(0, INITIALS_MAX),
    flags: { organizer: event.organizer, recurring: event.recurring },
    response: event.organizer ? 'accepted' : (event.response ?? null),
    join,
  }
}

/** Where a source stands now: working, stale, failing with nothing to show, or off. */
export function sourceStatus(provider: Pick<Provider, 'id' | 'label' | 'demo'>, reading: Reading | null, now: number) {
  const syncedAt = reading?.syncedAt ?? null
  const failure = reading?.error ?? null
  const synced = syncedAt === null ? null : new Date(syncedAt).toISOString()
  const error = failure === null ? null : plainLine(failure, 120)
  const status = (state: SourceState): SourceStatus => ({
    id: provider.id,
    label: provider.label,
    state,
    synced_at: synced,
    error,
    demo: provider.demo === true,
  })
  if (reading === null) {
    return status('off')
  }
  if (reading.syncedAt === null) {
    return status('error')
  }
  return status(reading.error !== null || now - reading.syncedAt > STALE_MS ? 'stale' : 'ok')
}

const startOf = (item: PresenceItem) => Date.parse(item.started)
const endOf = (item: PresenceItem) => Date.parse(item.ends)
const talks = (item: PresenceItem) => item.kind === 'meeting' || item.kind === 'call'

/** The user declined it, so it is neither on now nor next. */
const declined = (item: PresenceItem) => item.response === 'declined'

/** The user has not answered it: on the calendar, but not a sign of being in it. */
export const unanswered = (item: PresenceItem) => item.response === 'needs_action'

/** A meeting the user takes part in, or one whose answer the source does not tell. */
const attended = (item: PresenceItem) => talks(item) && !unanswered(item)

/**
 * What is on now, first to last: an attended meeting or call, one answered maybe, focus, an
 * unanswered one, away.
 */
function rankOf(item: PresenceItem): number {
  if (attended(item)) {
    return item.response === 'tentative' ? 1 : 0
  }
  if (item.kind === 'focus') {
    return 2
  }
  return talks(item) ? 3 : 4
}

/** The event on now, by rank, the latest to start first; a declined one never. */
function current(items: readonly PresenceItem[], now: number): PresenceItem | null {
  const on = items.filter((item) => !declined(item) && startOf(item) <= now && now < endOf(item))
  on.sort((a, b) => (rankOf(a) === rankOf(b) ? startOf(b) - startOf(a) : rankOf(a) - rankOf(b)))
  return on[0] ?? null
}

/** The day around `now` from every source's last read, without the events the user left. */
export function presenceOf(
  readings: readonly { provider: Pick<Provider, 'id' | 'label' | 'demo'>; reading: Reading }[],
  now: number,
  day: { start: number; end: number },
  left: ReadonlySet<string>,
): Presence {
  const byId = new Map<string, PresenceItem>()
  for (const { reading } of readings) {
    for (const item of reading.items) {
      byId.set(item.id, item)
    }
  }
  const items = [...byId.values()].sort((a, b) =>
    startOf(a) === startOf(b) ? endOf(a) - endOf(b) : startOf(a) - startOf(b),
  )
  const next = items.find(
    (item) => talks(item) && !declined(item) && startOf(item) > now && startOf(item) - now <= NEXT_WITHIN_MS,
  )
  return {
    now: current(
      items.filter((item) => !left.has(item.id)),
      now,
    ),
    next: next ?? null,
    agenda: items.filter((item) => startOf(item) < day.end && endOf(item) > day.start),
    sources: readings.map(({ provider, reading }) => sourceStatus(provider, reading, now)),
  }
}
