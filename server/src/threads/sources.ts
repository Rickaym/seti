import { shownSlackName, slackPlace, idsIn, readableSlack } from '@seti/shared'
import type { ChannelRecord } from '../store/channels.js'
import { slackNames, type SlackName } from '../store/slack-names.js'
import { GMAIL } from './gmail-source.js'
import { WHATSAPP } from './whatsapp-source.js'

/** A message a webhook delivered from a conversation agents may have posted in. */
export interface InboundMessage {
  service: string
  container: string
  /** The thread it replies in; null for a message outside any thread. */
  thread: string | null
  message: string
  /** The author's id in that service, a user or a bot. */
  author: string
  author_name: string | null
  bot: boolean
  text: string
  /** A direct message between two people, where replies seldom use threads. */
  direct: boolean
  /** Whose message it quotes: the user's account's (an agent's among them), someone else's, or none. */
  quotes: 'own' | 'other' | null
}

/** How Seti reads the messages one webhook sender delivers, to route replies in followed threads. */
export interface ThreadSource {
  service: string
  /** The service as people name it, such as Slack. */
  label: string
  /** Whether message ids sort by time, so a reply older than the agent's message is known. */
  ordered: boolean
  /** Whether a message event no filter decides reaches subscribers only when it mentions the user. */
  mentionsOnlyUnfiltered: boolean
  /** Whether the delivery is a message event at all, edits and joins included. */
  isMessage: (payload: unknown) => boolean
  /** A new message someone wrote; null for edits, deletions, joins and anything else. */
  read: (payload: unknown) => InboundMessage | null
  /** The author's own name on a message event, from the profile Slack sends with it. */
  profileName: (payload: unknown) => SlackName | null
  /** How a conversation and an author read, by name when Seti knows it, as in `#deploys`. */
  place: (container: string) => Promise<string>
  author: (id: string, given: string | null) => Promise<string>
  /** A message's text with names in place of the ids and markup Seti knows. */
  readable: (text: string) => Promise<string>
  /** Whether the message mentions the workspace user the sender's app is authorised for. */
  mentionsOwner: (payload: unknown) => boolean
  /** A link to a message, in its thread when it has one; null when the workspace is unknown. */
  link: (space: string, container: string, message: string, thread: string) => string | null
}

type Fields = Record<string, unknown>

const isFields = (value: unknown): value is Fields =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const text = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null)

const TS = /^\d{10}\.\d{6}$/
const CHANNEL = /^[A-Z0-9]{8,}$/
/** Subtypes of a new message someone wrote, as opposed to edits, deletions and joins. */
const WRITTEN = new Set(['thread_broadcast', 'file_share', 'bot_message', 'me_message'])

const slackEvent = (payload: unknown): Fields | null =>
  isFields(payload) && isFields(payload.event) && payload.event.type === 'message' ? payload.event : null

function authorName(event: Fields): string | null {
  const profile = isFields(event.user_profile) ? event.user_profile : {}
  const bot = isFields(event.bot_profile) ? event.bot_profile : {}
  return text(profile.display_name) ?? text(profile.real_name) ?? text(bot.name) ?? text(event.username)
}

/** A message someone wrote, not an edit, deletion, join or other change. */
const written = (event: Fields) =>
  event.subtype === undefined || (typeof event.subtype === 'string' && WRITTEN.has(event.subtype))

const matching = (value: unknown, pattern: RegExp): string | null => {
  const found = text(value)
  return found !== null && pattern.test(found) ? found : null
}

function readSlack(payload: unknown): InboundMessage | null {
  const event = slackEvent(payload)
  if (event === null || !written(event)) {
    return null
  }
  const ts = matching(event.ts, TS)
  const channel = matching(event.channel, CHANNEL)
  const author = text(event.user) ?? text(event.bot_id)
  if (ts === null || channel === null || author === null) {
    return null
  }
  const thread = matching(event.thread_ts, TS)
  return {
    service: 'slack',
    container: channel,
    thread: thread === ts ? null : thread,
    message: ts,
    author,
    author_name: authorName(event),
    bot: text(event.bot_id) !== null || event.subtype === 'bot_message',
    text: typeof event.text === 'string' ? event.text : '',
    direct: event.channel_type === 'im',
    quotes: null,
  }
}

/** The author of a Slack message event with the name its own profile gives. */
function slackAuthorName(payload: unknown): SlackName | null {
  const event = slackEvent(payload)
  const author = event === null ? null : (text(event.user) ?? text(event.bot_id))
  const name = event === null ? null : authorName(event)
  return author === null || name === null ? null : { id: author, kind: 'user', name }
}

/** The users a Slack delivery is for: `authorizations[].user_id`, or the older `authed_users`. */
function authorisedUsers(payload: Fields): string[] {
  const authorizations = Array.isArray(payload.authorizations) ? payload.authorizations : []
  const users = authorizations.map((a: unknown) => (isFields(a) ? text(a.user_id) : null))
  const authed = Array.isArray(payload.authed_users) ? payload.authed_users.map(text) : []
  return [...users, ...authed].filter((id): id is string => id !== null)
}

function slackMentionsOwner(payload: unknown): boolean {
  const event = slackEvent(payload)
  if (event === null || !isFields(payload) || typeof event.text !== 'string') {
    return false
  }
  const said = event.text
  return authorisedUsers(payload).some((id) => said.includes(`<@${id}>`) || said.includes(`<@${id}|`))
}

function slackLink(space: string, container: string, message: string, thread: string): string | null {
  if (space === '') {
    return null
  }
  const base = `https://${space}.slack.com/archives/${container}/p${message.replace('.', '')}`
  return thread === message ? base : `${base}?thread_ts=${thread}&cid=${container}`
}

const SLACK: ThreadSource = {
  service: 'slack',
  label: 'Slack',
  ordered: true,
  mentionsOnlyUnfiltered: true,
  isMessage: (payload) => slackEvent(payload) !== null,
  read: readSlack,
  profileName: slackAuthorName,
  place: async (container) => `Slack ${slackPlace(container, await slackNames.of([container]))}`,
  author: async (id, given) => given ?? shownSlackName(id, await slackNames.of([id])) ?? id,
  readable: async (body) => readableSlack(body, await slackNames.of(idsIn(body))),
  mentionsOwner: slackMentionsOwner,
  link: slackLink,
}

const SOURCES: readonly ThreadSource[] = [SLACK, WHATSAPP, GMAIL]

/** The thread source of a service, such as slack or whatsapp; undefined for others. */
export const threadSource = (service: string): ThreadSource | undefined =>
  SOURCES.find((source) => source.service === service)

/** How Seti reads a webhook's messages: Slack's sender, or WhatsApp once its bridge posted. */
export const channelThreadSource = (channel: Pick<ChannelRecord, 'preset' | 'thread_service'>) =>
  threadSource(channel.preset === SLACK.service ? SLACK.service : (channel.thread_service ?? ''))
