import { unanswered, type Presence, type PresenceItem } from './presence.js'
import type { Heard } from './useListening.js'

const MIN = 60_000

const CLOCK = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' })

/** A time of day in this browser's time zone, such as 3:30 PM. */
export const clock = (iso: string) => CLOCK.format(new Date(iso))

/** Where an event happens and until when, such as Google Meet, until 3:30 PM. */
export const untilLine = (item: Pick<PresenceItem, 'detail' | 'ends'>) =>
  item.detail === null ? `Until ${clock(item.ends)}` : `${item.detail}, until ${clock(item.ends)}`

/** Whole minutes from `now` until `iso`, rounded up, never below zero. */
export const minutesUntil = (iso: string, now: number) => Math.max(0, Math.ceil((Date.parse(iso) - now) / MIN))

/** A span of minutes in words: 12 min, 1 h or 1 h 5 min. */
export function minutes(count: number): string {
  if (count < 60) {
    return `${String(count)} min`
  }
  const rest = count % 60
  const hours = `${String(Math.floor(count / 60))} h`
  return rest === 0 ? hours : `${hours} ${String(rest)} min`
}

const two = (n: number) => String(n).padStart(2, '0')

/** Time since `iso` as a running clock: 18:04, or 1:02:03 past an hour. */
export function elapsed(iso: string, now: number): string {
  const seconds = Math.max(0, Math.floor((now - Date.parse(iso)) / 1000))
  const h = Math.floor(seconds / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  const s = seconds % 60
  return h > 0 ? `${String(h)}:${two(m)}:${two(s)}` : `${String(m)}:${two(s)}`
}

/** This browser's day around `now`: its local midnight and the next one. */
export function dayAround(now: number): { from: string; to: string } {
  const start = new Date(now)
  start.setHours(0, 0, 0, 0)
  const end = new Date(start)
  end.setDate(end.getDate() + 1)
  return { from: start.toISOString(), to: end.toISOString() }
}

/**
 * What the card shows, one thing at a time: a meeting on now, one on now the user has not
 * answered (`calendar`), next up, then focus or away; `asOf` is when the source last worked
 * while it is stale, else null.
 */
export interface CardState {
  kind: 'meeting' | 'calendar' | 'next' | 'focus' | 'away'
  item: PresenceItem
  asOf: string | null
}

const talks = (item: PresenceItem) => item.kind === 'meeting' || item.kind === 'call'
const ended = (item: PresenceItem, now: number) => Date.parse(item.ends) <= now

/**
 * What is on and next at `now` on this browser's clock, from the last poll however old: an event
 * drops at its end, and next up is on from its start, before focus or away.
 */
export function liveAt(presence: Presence, now: number): { now: PresenceItem | null; next: PresenceItem | null } {
  const on = presence.now !== null && !ended(presence.now, now) ? presence.now : null
  const next = presence.next !== null && !ended(presence.next, now) ? presence.next : null
  if (next === null || Date.parse(next.started) > now) {
    return { now: on, next }
  }
  const keep = on !== null && talks(on) && (!unanswered(on) || unanswered(next))
  return { now: keep ? on : next, next: null }
}

/** When the source of `item` last worked, while it is stale; null while it works. */
function staleAsOf(presence: Presence, item: PresenceItem): string | null {
  const source = presence.sources.find((one) => item.id.startsWith(`${one.id}:`))
  return source?.state === 'stale' ? source.synced_at : null
}

export function cardState(presence: Presence | null | undefined, now: number): CardState | null {
  if (presence === null || presence === undefined) {
    return null
  }
  const live = liveAt(presence, now)
  const state = (kind: CardState['kind'], item: PresenceItem): CardState => ({
    kind,
    item,
    asOf: staleAsOf(presence, item),
  })
  if (live.now !== null && talks(live.now) && !unanswered(live.now)) {
    return state('meeting', live.now)
  }
  if (live.now !== null && talks(live.now)) {
    return state('calendar', live.now)
  }
  if (live.next !== null) {
    return state('next', live.next)
  }
  if (live.now === null) {
    return null
  }
  return state(live.now.kind === 'away' ? 'away' : 'focus', live.now)
}

/** A meeting this close still outranks music on the card, so its Join stays in reach. */
const JOIN_SOON_MS = 10 * MIN

/** What the card shows: a calendar state, or what plays. */
export type Shown = CardState | { kind: 'listening'; heard: Heard; asOf: null }

/**
 * One thing at a time: a meeting on now, attended or not yet answered, then next up within ten
 * minutes, then what plays, then next up later, focus or away.
 */
export function shownState(presence: Presence | null | undefined, heard: Heard | null, now: number): Shown | null {
  const state = cardState(presence, now)
  const soon = state?.kind === 'next' && Date.parse(state.item.started) - now <= JOIN_SOON_MS
  if (state?.kind === 'meeting' || state?.kind === 'calendar' || soon || heard === null) {
    return state
  }
  return { kind: 'listening', heard, asOf: null }
}

const SOON = 15

/** The one calendar fact a meeting on now shows: its end when near, else Organizer or Recurring. */
export function factOf(item: PresenceItem, now: number): string | null {
  const left = minutesUntil(item.ends, now)
  if (left <= SOON) {
    return `Ends in ${minutes(left)}`
  }
  if (item.flags.organizer) {
    return 'Organizer'
  }
  return item.flags.recurring ? 'Recurring' : null
}

/** What a meeting on now makes you: in a meeting, or maybe in one when you answered maybe. */
export function meetingWord(item: PresenceItem): string {
  const word = item.kind === 'call' ? 'on a call' : 'in a meeting'
  return item.response === 'tentative' ? `Maybe ${word}` : `${word.slice(0, 1).toUpperCase()}${word.slice(1)}`
}

/** The kicker and title of a state in one line, as the rail's tooltip says it. */
export function stateLine(state: CardState, now: number): string {
  const line = kickerLine(state, now)
  return state.asOf === null ? line : `${line}, as of ${clock(state.asOf)}`
}

function kickerLine(state: CardState, now: number): string {
  const { title } = state.item
  switch (state.kind) {
    case 'meeting':
      return `${state.item.response === 'tentative' ? 'Maybe in a meeting' : 'In a meeting'}: ${title}`
    case 'calendar':
      return `On your calendar now: ${title}`
    case 'next':
      return `Next up in ${minutes(minutesUntil(state.item.started, now))}: ${title}`
    case 'focus':
      return `Focus block until ${clock(state.item.ends)}`
    case 'away':
      return `Away until ${clock(state.item.ends)}`
  }
}
