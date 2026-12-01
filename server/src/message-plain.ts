import { idsIn, readableSlack, shownSlackName, slackPlace, type RequestPlain } from '@seti/shared'
import { now } from './db.js'
import { everyoneMention, messageSend, shownMessage, titleName, type MessageSend } from './policy/plain-message.js'
import { NAME_STALE_MS } from './slack/destination.js'
import { slackNames } from './store/slack-names.js'

const MESSAGE_CHARS = 6000

const isPerson = (id: string) => /^[UW]/.test(id)

/** Where a Slack send goes, by the name Seti last learned from Slack, and whether it knows it. */
async function slackPlaceOf(target: string): Promise<{ place: string; known: boolean; stale: string | null }> {
  const seen = await slackNames.seen(target)
  const names = new Map(seen === undefined ? [] : [[target, titleName(seen.name)]])
  const shown = shownSlackName(target, names)
  const known = shown !== null && shown.replace('#', '') !== ''
  const old = seen !== undefined && Date.parse(now()) - Date.parse(seen.learned_at) > NAME_STALE_MS
  const stale = old ? `Name last seen ${seen.learned_at.slice(0, 10)}` : null
  return { place: known ? shown : slackPlace(target, new Map()), known, stale }
}

const VERBS = {
  send: { thread: 'Reply in a thread in', dm: 'Message', channel: 'Send to' },
  draft: { thread: 'Draft a reply in a thread in', dm: 'Draft a message to', channel: 'Draft a message in' },
  schedule: {
    thread: 'Schedule a reply in a thread in',
    dm: 'Schedule a message to',
    channel: 'Schedule a message in',
  },
} as const

function slackTitle(send: MessageSend, place: string, dm: boolean): string {
  const verbs = VERBS[send.kind]
  const direct = dm ? verbs.dm : verbs.channel
  const verb = send.thread ? verbs.thread : direct
  return `${verb} ${place}${send.broadcast ? ', also posted to the channel' : ''}`
}

function whatsappTitle(send: MessageSend): string {
  const group = send.target.endsWith('@g.us')
  const to = group ? `the WhatsApp group ${send.target}` : `${send.target} on WhatsApp`
  return send.thread ? `Reply to a message from ${to}` : `Message ${to}`
}

/** The second line's facts: when it posts, that it is a draft, files and wide mentions. */
function factsOf(send: MessageSend, everyone: string | null, stale: string | null): string[] {
  const when = send.postAt === null ? null : `Posts at ${new Date(send.postAt * 1000).toISOString().slice(0, 16)} UTC`
  const draft = send.kind === 'draft' ? 'Saved as a draft, not sent' : null
  const files = send.files.length === 0 ? null : `Files attached: ${send.files.join(', ')}`
  const mentions = send.mentions.length === 0 ? null : `Mentions ${String(send.mentions.length)} people`
  const wide = everyone === null ? null : `Mentions ${everyone}`
  return [when, draft, files, mentions, wide, stale].filter((fact): fact is string => fact !== null)
}

/** The text with Slack's ids for people and channels shown by the names Seti knows. */
async function readable(send: MessageSend): Promise<string> {
  return send.app === 'slack' ? readableSlack(send.text, await slackNames.of(idsIn(send.text)), false) : send.text
}

const clip = (text: string) => (text.length > MESSAGE_CHARS ? `${text.slice(0, MESSAGE_CHARS - 3)}...` : text)

/**
 * A message send in plain words: where it goes by name, the facts that matter, and the text it
 * posts as people will read it; null for any call Seti does not read in full. A notification may
 * answer it only when Seti knows the name and it mentions no whole channel and attaches no files.
 */
export async function messageWords(tool: string, input: Record<string, unknown>): Promise<RequestPlain | null> {
  const send = messageSend(tool, input)
  if (send === null) {
    return null
  }
  const slack = send.app === 'slack' ? await slackPlaceOf(send.target) : null
  const dm = isPerson(send.target) || (send.target.startsWith('D') && slack?.known === true)
  const title = slack === null ? whatsappTitle(send) : slackTitle(send, slack.place, dm)
  const message = shownMessage(await readable(send))
  const everyone = everyoneMention(send.text)
  const facts = factsOf(send, everyone, slack?.stale ?? null)
  const quick = slack?.known === true && everyone === null && send.files.length === 0 && !send.broadcast
  return {
    actions: [{ text: title, title: null, quoted: false }],
    note: facts.length === 0 ? null : facts.join(', '),
    warn: everyone !== null,
    quick,
    message: clip(message),
  }
}
