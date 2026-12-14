import type { ModMcpResult } from '@seti/mod-api'
import type { CalendarEvent } from './presence.js'

type Json = Record<string, unknown>

const isJson = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value)

const textOf = (value: unknown) => (typeof value === 'string' && value.trim() !== '' ? value : null)

/** The first of `keys` that holds text. */
function firstText(record: Json, keys: readonly string[]): string | null {
  for (const key of keys) {
    const found = textOf(record[key])
    if (found !== null) {
      return found
    }
  }
  return null
}

const LIST_KEYS = ['events', 'items', 'meetings', 'results', 'data', 'upcoming'] as const
const ID_KEYS = ['calendar_id', 'calendarId', 'id', 'event_id', 'eventId', 'ical_uid'] as const
const TITLE_KEYS = ['title', 'summary', 'name', 'subject'] as const
const START_KEYS = ['start', 'start_time', 'starts_at', 'startTime', 'start_at'] as const
const END_KEYS = ['end', 'end_time', 'ends_at', 'endTime', 'end_at'] as const
const JOIN_KEYS = [
  'conference_url',
  'conferenceUrl',
  'join_url',
  'joinUrl',
  'meet_url',
  'meeting_url',
  'hangout_link',
  'hangoutLink',
  'video_url',
] as const
const COUNT_KEYS = ['attendee_count', 'attendeeCount', 'attendees_count'] as const
const NAME_KEYS = ['name', 'display_name', 'displayName', 'full_name'] as const

/** What the tool answered as data: its structured content, else the JSON of its first text. */
function payloadOf(result: ModMcpResult): unknown {
  if (result.structuredContent !== null && result.structuredContent !== undefined) {
    return result.structuredContent
  }
  for (const block of Array.isArray(result.content) ? result.content : []) {
    if (isJson(block) && typeof block.text === 'string') {
      try {
        return JSON.parse(block.text) as unknown
      } catch {
        continue
      }
    }
  }
  return null
}

function listOf(payload: unknown): unknown[] {
  if (Array.isArray(payload)) {
    return payload
  }
  if (!isJson(payload)) {
    return []
  }
  const key = LIST_KEYS.find((name) => Array.isArray(payload[name]))
  return key === undefined ? [] : (payload[key] as unknown[])
}

/** A date and time as an instant; a date alone, as an all-day event has, is no time of day. */
function instantOf(value: unknown): string | null {
  const text = isJson(value) ? firstText(value, ['dateTime', 'date_time', 'datetime']) : textOf(value)
  if (text?.includes('T') !== true) {
    return null
  }
  const ms = Date.parse(text)
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null
}

function timeAt(record: Json, keys: readonly string[]): string | null {
  for (const key of keys) {
    const found = instantOf(record[key])
    if (found !== null) {
      return found
    }
  }
  return null
}

/** A person's name as the service writes it, a string or a record with a name field. */
function nameOf(person: unknown): string | null {
  if (typeof person === 'string') {
    return textOf(person)
  }
  return isJson(person) ? firstText(person, NAME_KEYS) : null
}

/** The names of the people on it, where the service gives them, and how many there are. */
function peopleOf(record: Json): { names: string[]; count: number } {
  const listed: unknown[] = Array.isArray(record.attendees) ? record.attendees : []
  const names = listed.map(nameOf).filter((name): name is string => name !== null && !name.includes('@'))
  const counted = COUNT_KEYS.map((key) => record[key]).find((value) => typeof value === 'number')
  const count = typeof counted === 'number' && Number.isFinite(counted) ? Math.max(0, Math.floor(counted)) : 0
  return { names, count: Math.max(count, listed.length) }
}

const isUrl = (text: string | null) => text !== null && /^https?:\/\//i.test(text.trim())

function flagsOf(record: Json) {
  const organizer = record.organizer
  return {
    organizer: record.is_organizer === true || (isJson(organizer) && organizer.self === true),
    recurring:
      record.recurring === true ||
      record.is_recurring === true ||
      textOf(record.recurring_event_id) !== null ||
      textOf(record.recurringEventId) !== null,
  }
}

/** One item as an event, or null when it has no start and end with a time of day. */
function eventOf(item: unknown, index: number): CalendarEvent | null {
  if (!isJson(item)) {
    return null
  }
  const start = timeAt(item, START_KEYS)
  const end = timeAt(item, END_KEYS)
  if (start === null || end === null) {
    return null
  }
  const place = textOf(item.location)
  const people = peopleOf(item)
  return {
    id: firstText(item, ID_KEYS) ?? `${start}#${String(index)}`,
    kind: 'meeting',
    title: firstText(item, TITLE_KEYS) ?? '',
    location: isUrl(place) ? null : place,
    start,
    end,
    attendees: people.names,
    people: people.count,
    ...flagsOf(item),
    join: firstText(item, JOIN_KEYS) ?? (isUrl(place) ? place : null),
  }
}

/**
 * The events a calendar tool answered, read leniently: any field that is missing or odd counts
 * as absent, and an item without a start and end time is left out rather than failing the read.
 */
export function eventsOf(result: ModMcpResult): CalendarEvent[] {
  return listOf(payloadOf(result))
    .map(eventOf)
    .filter((event): event is CalendarEvent => event !== null)
}
