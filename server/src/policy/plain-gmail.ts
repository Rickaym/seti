import type { MessageEdit, PlainEmail, RequestPlain } from '@seti/shared'
import { lookAlikeHosts } from '../key-host-flags.js'
import { htmlDiffers, readHtml } from './email-html.js'
import type { GmailSpec as Spec, GmailVerb } from './plain-gmail-table.js'
import { oneLineName, shownMessage, visible } from './plain-message.js'

/** What an earlier read in the agent's turn said of a message; Seti never fetches mail for it. */
export interface SeenMessage {
  subject: string | null
  from: string | null
  date: string | null
}

export interface GmailLookup {
  message: (id: string) => SeenMessage | null
}

/** The most recipients a notification may send to: three lines fit its card with no More. */
const QUICK_RECIPIENTS = 3
/** The most characters an edited email text may have; Gmail's own limit is its 25 MB message. */
const BODY_MAX = 100_000

/** A plain address: one @, a name before it, a dotted host after it, no spaces or brackets. */
function plainAddress(address: string): boolean {
  const [name, host, ...rest] = address.split('@')
  const dotted = host !== undefined && host.includes('.') && !host.startsWith('.') && !host.endsWith('.')
  return rest.length === 0 && name !== undefined && name !== '' && dotted && !/[\s<>"]/.test(address)
}

/** The tools whose call writes an email, with the argument holding its text. */
const BODY_FIELD: Readonly<Record<MailVerb, string>> = {
  send: 'body',
  reply: 'body',
  forward: 'forwardText',
  draft: 'body',
  redraft: 'body',
}

const textOf = (input: Record<string, unknown>, key: string) => {
  const value = input[key]
  return typeof value === 'string' ? value : null
}

const listOf = (input: Record<string, unknown>, key: string): string[] => {
  const value = input[key]
  return Array.isArray(value) ? value.filter((one): one is string => typeof one === 'string') : []
}

/** Each address in full as Gmail gets it, minus hidden characters; never a display name alone. */
function addressesOf(input: Record<string, unknown>) {
  let hid = false
  const shown = (key: string) =>
    listOf(input, key).map((one) => {
      const seen = visible(one)
      hid ||= seen.hid
      return seen.text.trim()
    })
  const to = shown('to')
  const cc = shown('cc')
  const bcc = shown('bcc')
  return { to, cc, bcc, hid }
}

/** Addresses that are not plain, use international letters, or look like another recipient's. */
function addressFlags(all: readonly string[]): string[] {
  const odd = all.flatMap((one) => {
    if (!plainAddress(one)) {
      return [`Not a plain address: ${one}`]
    }
    return /[^\x20-\x7e]/.test(one) ? [`International letters in ${one}`] : []
  })
  const hosts = [...new Set(all.map((one) => one.split('@').at(-1)?.toLowerCase() ?? ''))].filter((one) => one !== '')
  return [...odd, ...lookAlikeHosts(hosts)]
}

const more = (n: number) => (n > 1 ? ` and ${String(n - 1)} more` : '')

type MailVerb = 'send' | 'reply' | 'forward' | 'draft' | 'redraft'

/** The facts a headline reads: the first recipient and a count of the others, and the call. */
interface Heading {
  whom: string | null
  input: Record<string, unknown>
  seen: SeenMessage | null
}

function replyHeadline({ whom, input, seen }: Heading): string {
  if (whom !== null) {
    return `Reply to ${whom}`
  }
  if (input.replyAll === true) {
    return 'Reply to everyone on the thread'
  }
  const from = seen?.from ?? null
  return from === null ? 'Reply to the sender' : `Reply to ${oneLineName(from)}`
}

/** Each verb's headline: who the email goes to, as its first recipient and a count of the others. */
const HEADLINES: Readonly<Record<MailVerb, (heading: Heading) => string>> = {
  send: ({ whom, input }) => {
    if (textOf(input, 'draftId') !== null) {
      return 'Send a saved draft'
    }
    return whom === null ? 'Send an email' : `Email ${whom}`
  },
  reply: replyHeadline,
  forward: ({ whom }) => (whom === null ? 'Forward an email' : `Forward to ${whom}`),
  draft: ({ whom }) => (whom === null ? 'Draft an email' : `Draft to ${whom}`),
  redraft: ({ whom }) => (whom === null ? 'Update a draft' : `Update a draft to ${whom}`),
}

function headline(verb: MailVerb, all: readonly string[], heading: Omit<Heading, 'whom'>): string {
  const first = all[0]
  return HEADLINES[verb]({ ...heading, whom: first === undefined ? null : `${first}${more(all.length)}` })
}

/** What a forward carries as an earlier read in the turn named it, else that it is not shown. */
function forwardFact(seen: SeenMessage | null): string {
  if (seen === null || (seen.subject === null && seen.from === null)) {
    return 'Forwards a message Seti has not seen; its content is not shown here'
  }
  const subject = seen.subject === null ? 'a message' : `"${oneLineName(seen.subject, 120)}"`
  const from = seen.from === null ? '' : ` from ${oneLineName(seen.from)}`
  const date = seen.date === null ? '' : `, ${oneLineName(seen.date, 40)}`
  return `Forwards ${subject}${from}${date}`
}

/** The text readers see: the plain body, or the HTML's text with each link's address. */
function bodyOf(input: Record<string, unknown>, field: string) {
  const body = textOf(input, field)
  const html = textOf(input, 'htmlBody')
  const read = html === null ? null : readHtml(html)
  if (body !== null && body.trim() !== '') {
    const differs = read === null ? null : htmlDiffers(body, read)
    return { text: body, differs: differs === null ? null : `HTML differs from the text shown: ${differs}`, read }
  }
  if (read !== null) {
    const hides = read.hidden.length === 0 ? null : `The HTML holds ${read.hidden.join(', ')}`
    return { text: read.text, differs: hides, read }
  }
  return { text: '', differs: null, read }
}

function attachmentNames(input: Record<string, unknown>): string[] {
  const value = input.attachments
  const list = Array.isArray(value) ? (value as Record<string, unknown>[]) : []
  return list.map((one) => {
    const name = typeof one.filename === 'string' ? oneLineName(one.filename, 80) : ''
    return name === '' ? 'a file with no name' : name
  })
}

/** The in-place edit an email offers: its plain text and subject, with the HTML written again. */
function editOf(spec: Spec, input: Record<string, unknown>, field: string, rich: boolean): MessageEdit | null {
  const body = textOf(input, field)
  if (spec.verb === 'redraft' || body === null || body.trim() === '' || textOf(input, 'draftId') !== null) {
    return null
  }
  const subject = 'subject' in spec.fields ? 'subject' : null
  const html = textOf(input, 'htmlBody') === null ? null : 'htmlBody'
  return { field, max: BODY_MAX, broadcasts: false, subject, html, simplifies: html !== null && rich }
}

/** The "Re:" marks a subject may start with, which a reply's subject carries once. */
const RE = /^(?:re\s*:\s*)+/i

/**
 * The subject of the thread an earlier read of the turn named, on one clean line with any "Re:"
 * taken off, and whether its subject or sender held hidden characters; null when Seti saw none.
 */
function threadOf(answering: boolean, seen: SeenMessage | null): { thread: string | null; hid: boolean } {
  if (!answering || seen === null) {
    return { thread: null, hid: false }
  }
  const hid = visible(seen.subject ?? '').hid || visible(seen.from ?? '').hid
  const thread = oneLineName(seen.subject ?? '', 120)
    .replace(RE, '')
    .trim()
  return { thread: thread === '' ? null : thread, hid }
}

/**
 * Whom and when a reply answers, as an earlier read named the message; a send or draft into a
 * thread names its subject too, since its own subject line is the agent's. Else it says so.
 */
function threadFact(verb: MailVerb, seen: SeenMessage | null, thread: string | null): string {
  if (seen === null || (seen.subject === null && seen.from === null)) {
    const where = verb === 'reply' ? 'Replies in a thread' : 'In a thread'
    return `${where} Seti has not seen; its subject is not shown here`
  }
  const named = verb === 'reply' || thread === null ? '' : `"${thread}" from `
  const whom = seen.from === null ? named.replace(/ from $/, '') : `${named}${oneLineName(seen.from)}`
  const date = seen.date === null ? '' : `, ${oneLineName(seen.date, 40)}`
  return `In reply to ${whom === '' ? 'a message' : whom}${date}`
}

/** The message a reply or forward names, or the one a send or draft names as its thread. */
function answeredId(verb: MailVerb, input: Record<string, unknown>): string | null {
  if (verb === 'reply' || verb === 'forward') {
    return textOf(input, 'messageId')
  }
  return textOf(input, 'replyToMessageId') ?? textOf(input, 'replyThreadId')
}

/** Whether the email answers a thread: a reply, or a send or draft that names one. */
const answers = (verb: MailVerb, input: Record<string, unknown>) =>
  verb === 'reply' || ((verb === 'send' || verb === 'draft') && answeredId(verb, input) !== null)

/** The facts under the headline. */
function factsOf(verb: MailVerb, input: Record<string, unknown>, content: ReturnType<typeof contentOf>) {
  const { seen, email, problems } = content
  const notes = [
    verb === 'forward' ? forwardFact(seen) : '',
    answers(verb, input) ? threadFact(verb, seen, email.thread) : '',
    verb === 'send' && textOf(input, 'draftId') !== null ? 'Sends the draft as saved; its text is not shown here' : '',
    verb === 'reply' && input.replyAll === true ? 'Also goes to everyone else on the thread' : '',
    ...problems,
  ].filter((note) => note !== '')
  return notes
}

/** The subject as sent: the call's own, or for a reply "Re:" and its thread's subject. */
function subjectOf(spec: Spec, own: string, thread: string | null): string | null {
  if ('subject' in spec.fields) {
    return oneLineName(own, 300)
  }
  return spec.verb === 'reply' && thread !== null ? `Re: ${thread}` : null
}

/** What the email carries as its readers get it, and what keeps the request from being whole. */
function contentOf(spec: Spec, verb: MailVerb, input: Record<string, unknown>, look: GmailLookup) {
  const { to, cc, bcc, hid: hidAddress } = addressesOf(input)
  const all = [...to, ...cc, ...bcc]
  const answered = answeredId(verb, input)
  const seen = answered === null ? null : look.message(answered)
  const { thread, hid: hidThread } = threadOf(answers(verb, input), seen)
  const body = bodyOf(input, BODY_FIELD[verb])
  const message = body.text.trim() === '' ? null : shownMessage(body.text)
  const subject = visible(textOf(input, 'subject') ?? '')
  const hid = hidAddress || message?.hid === true || subject.hid || hidThread
  const problems = [
    ...(body.differs === null ? [] : [body.differs]),
    ...addressFlags(all),
    ...(hid ? ['Hidden characters removed here'] : []),
    ...(message?.cut === true ? ['The text is cut here; Details has all of it'] : []),
  ]
  const email: PlainEmail = {
    to,
    cc,
    bcc,
    subject: subjectOf(spec, subject.text, thread),
    thread,
    attachments: attachmentNames(input),
    signature: input.includeSignature === true,
  }
  return { all, seen, body, message, problems, email }
}

const isMail = (verb: GmailVerb): verb is MailVerb => verb in BODY_FIELD

/**
 * Whether a notification may answer the email: nothing to read with care, and a send goes to at
 * most a few people it shows, with no Bcc and no files. A forward and a draft update never.
 */
function quickOf(verb: MailVerb, input: Record<string, unknown>, content: ReturnType<typeof contentOf>): boolean {
  const sends = verb !== 'draft' && verb !== 'redraft'
  const careful = content.problems.length > 0 || textOf(input, 'draftId') !== null
  const wide = input.replyAll === true || wideFacts(verb, content).length > 0
  return !careful && verb !== 'forward' && verb !== 'redraft' && (!sends || !wide)
}

const count = (n: number, word: string) => `${String(n)} ${word}${n === 1 ? '' : 's'}`

/** Why a send waits for its card: many recipients, a Bcc, attached files. None for a draft. */
function wideFacts(verb: MailVerb, { email, all }: ReturnType<typeof contentOf>): string[] {
  if (verb === 'draft' || verb === 'redraft') {
    return []
  }
  return [
    all.length > QUICK_RECIPIENTS ? count(all.length, 'recipient') : '',
    email.bcc.length > 0 ? 'With a Bcc' : '',
    email.attachments.length > 0 ? `With ${count(email.attachments.length, 'attached file')}` : '',
  ].filter((fact) => fact !== '')
}

/**
 * An email Gmail sends, replies, forwards or drafts, as its readers will get it: who it goes to,
 * its subject and text, and anything the request cannot show whole; null for any other verb.
 */
export function plainEmail(spec: Spec, input: Record<string, unknown>, look: GmailLookup): RequestPlain | null {
  const { verb } = spec
  if (!isMail(verb)) {
    return null
  }
  const content = contentOf(spec, verb, input, look)
  const { all, seen, body, message, problems, email } = content
  const notes = [...factsOf(verb, input, content), ...wideFacts(verb, content)]
  return {
    actions: [{ text: headline(verb, all, { input, seen }), title: null, quoted: false }],
    note: notes.length === 0 ? null : notes.join('. '),
    warn: problems.length > 0,
    quick: quickOf(verb, input, content),
    message: message?.text ?? null,
    sends: verb === 'send' || verb === 'reply' || verb === 'forward',
    edit: editOf(spec, input, BODY_FIELD[verb], body.read?.rich === true),
    email,
    others: 0,
    steps: null,
    accounted: true,
  }
}
