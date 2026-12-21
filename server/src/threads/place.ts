import { HttpError } from '../http.js'
import { slackNames } from '../store/slack-names.js'
import type { AddedPlace } from '../store/threads.js'
import { whatsappJid } from '../whatsapp/jid.js'

const SLACK_LINK = /^https:\/\/([a-z0-9-]+)\.slack\.com\/archives\/([A-Z0-9]{8,})(?:\/p(\d{10})(\d{6}))?\/?(?:[?#].*)?$/
const SLACK_CHANNEL = /^[CGD][A-Z0-9]{7,}$/
const SLACK_NAME = /^#([a-z0-9][a-z0-9._-]{0,79})$/
const TS = /^\d{10}\.\d{6}$/
const GMAIL_ID = /^[0-9a-f]{16}$/i
const GMAIL_LINK = /^https:\/\/mail\.google\.com\/mail\/[^#]*#[^/]+(?:\/[^/]+)*\/([a-z0-9]{16,32})\/?$/i

/** What the user can paste, as a refusal names it. */
const PLACE_WORDS =
  'a Slack channel or message link, #channel, a WhatsApp number or chat id, or a Gmail thread id or link'

/** The current instant as a Slack ts, so only messages after it reach a new follow. */
const slackNow = (at: string) => `${String(Math.floor(Date.parse(at) / 1000))}.000000`

const slackChannel = (container: string, space: string, at: string): AddedPlace => ({
  service: 'slack',
  space,
  container,
  thread: container,
  since: slackNow(at),
  url: space === '' ? null : `https://${space}.slack.com/archives/${container}`,
  every: true,
})

function slackLink(text: string, at: string): AddedPlace | null {
  const found = SLACK_LINK.exec(text)
  if (found === null) {
    return null
  }
  const [, space = '', container = '', seconds, micros] = found
  if (seconds === undefined || micros === undefined) {
    return slackChannel(container, space, at)
  }
  const given = new URL(text).searchParams.get('thread_ts')
  const thread = given !== null && TS.test(given) ? given : `${seconds}.${micros}`
  return { service: 'slack', space, container, thread, since: slackNow(at), url: text, every: false }
}

async function slackNamed(text: string, at: string): Promise<AddedPlace | null> {
  const name = SLACK_NAME.exec(text)?.[1]
  if (name === undefined) {
    return SLACK_CHANNEL.test(text) ? slackChannel(text, '', at) : null
  }
  const ids = await slackNames.named(name, 'channel')
  if (ids.length !== 1 || ids[0] === undefined) {
    const why = ids.length === 0 ? 'Seti has not seen a channel of that name' : 'several channels have that name'
    throw new HttpError(400, `#${name}: ${why}; paste the channel's link instead`)
  }
  return slackChannel(ids[0], '', at)
}

function whatsappChat(text: string, at: string): AddedPlace | null {
  const id = whatsappJid(text.replace(/^\+/, '').replace(/[\s()-]/g, ''))
  return id === null
    ? null
    : { service: 'whatsapp', space: '', container: id.jid, thread: id.jid, since: at, url: null, every: true }
}

// Gmail web encodes "f:<decimal thread number>" as a big-endian base-40 value.
const GMAIL_ALPHABET = 'BCDFGHJKLMNPQRSTVWXZbcdfghjklmnpqrstvwxz'

function gmailLinkId(token: string): string | null {
  if (GMAIL_ID.test(token)) {
    return token
  }
  let value = 0n
  for (const char of token) {
    const digit = GMAIL_ALPHABET.indexOf(char)
    if (digit < 0) {
      return null
    }
    value = value * 40n + BigInt(digit)
  }
  const hex = value.toString(16)
  if (hex.length % 2 !== 0) {
    return null
  }
  const payload = Buffer.from(hex, 'hex').toString('latin1')
  if (!/^f:[1-9]\d{17,18}$/.test(payload)) {
    return null
  }
  const id = BigInt(payload.slice(2)).toString(16)
  return GMAIL_ID.test(id) ? id : null
}

function gmailThread(text: string, at: string): AddedPlace | null {
  const id = GMAIL_ID.test(text) ? text : gmailLinkId(GMAIL_LINK.exec(text)?.[1] ?? '')
  if (id === null) {
    return null
  }
  const thread = id.toLowerCase()
  return { service: 'gmail', space: '', container: thread, thread, since: at, url: null, every: false }
}

/** The place a pasted link or id names, followed from `at` on; a 400 that says what fits else. */
export async function placeOf(text: string, at: string): Promise<AddedPlace> {
  const given = text.trim()
  const found =
    slackLink(given, at) ?? (await slackNamed(given, at)) ?? whatsappChat(given, at) ?? gmailThread(given, at)
  if (found === null) {
    throw new HttpError(400, `Seti cannot follow "${given.slice(0, 80)}"; give ${PLACE_WORDS}`)
  }
  return found
}
