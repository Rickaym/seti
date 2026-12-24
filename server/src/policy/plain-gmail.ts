import { plainLine, withoutHidden, type MessageEdit, type PlainEmail, type RequestPlain } from '@seti/shared'
import { lookAlikeHosts } from '../key-host-flags.js'
import { htmlDiffers, readHtml } from './email-html.js'
import type { GmailSpec as Spec, GmailVerb } from './plain-gmail-table.js'
import {
  answeredOf,
  blockSender,
  forwardFact,
  LEFT_OUT,
  leavesOutSender,
  senderOf,
  threadFact,
  threadOf,
  type GmailLookup,
  type SeenMessage,
} from './plain-gmail-thread.js'
import { shownMessage } from './plain-message.js'
import { replyingOf } from './plain-replying.js'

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
      const seen = withoutHidden(one)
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
  return from === null ? 'Reply to the sender' : `Reply to ${senderOf(from).shown}`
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
    const name = typeof one.filename === 'string' ? plainLine(one.filename, 80) : ''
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

/** The fact on the message the email answers or forwards, which quotes its sender's words. */
function answeredFact(verb: MailVerb, answers: boolean, seen: SeenMessage | null, thread: string | null) {
  if (verb === 'forward') {
    return forwardFact(seen)
  }
  return answers ? threadFact(verb, seen, thread) : null
}

/**
 * Whether the headline already names an address: the first recipient, or the sender of a reply
 * that names no recipients.
 */
const addressShown = (verb: MailVerb, input: Record<string, unknown>, all: readonly string[]) => (address: string) => {
  const first = all[0]
  return first === undefined
    ? verb === 'reply' && input.replyAll !== true
    : first.toLowerCase() === address.toLowerCase()
}

/** The message a reply answers as the request's own block, when a read named it. */
function replyingTo(seen: SeenMessage | null, thread: string | null, shown: (address: string) => boolean) {
  if (seen === null) {
    return null
  }
  const sender = seen.from === null ? { from: null, fromHint: null } : blockSender(seen.from, shown)
  const { text = null, cut = false } = seen.excerpt ?? {}
  const block = replyingOf({ kind: 'reply', where: thread, ...sender, at: seen.date, text, cut }, 'No subject')
  return block === null ? null : { ...block, hid: block.hid || seen.excerpt?.hid === true }
}

/** The facts under the headline. */
function factsOf(verb: MailVerb, input: Record<string, unknown>, content: ReturnType<typeof contentOf>) {
  const { answered, problems } = content
  const notes = [
    answered ?? '',
    verb === 'send' && textOf(input, 'draftId') !== null ? 'Sends the draft as saved; its text is not shown here' : '',
    verb === 'reply' && input.replyAll === true ? 'Also goes to everyone else on the thread' : '',
    ...problems,
  ].filter((note) => note !== '')
  return notes
}

/** The subject as sent: the call's own, or for a reply "Re:" and its thread's subject. */
function subjectOf(spec: Spec, own: string, thread: string | null): string | null {
  if ('subject' in spec.fields) {
    return plainLine(own, 300)
  }
  return spec.verb === 'reply' && thread !== null ? `Re: ${thread}` : null
}

/** What makes the email one to read with care: odd HTML or addresses, hidden text, a cut. */
function problemsOf(body: ReturnType<typeof bodyOf>, all: readonly string[], hid: boolean, cut: boolean): string[] {
  return [
    ...(body.differs === null ? [] : [body.differs]),
    ...addressFlags(all),
    ...(hid ? ['Hidden characters removed here'] : []),
    ...(cut ? ['The text is cut here; Details has all of it'] : []),
  ]
}

/** What the email carries as its readers get it, and what keeps the request from being whole. */
function contentOf(spec: Spec, verb: MailVerb, input: Record<string, unknown>, look: GmailLookup) {
  const { to, cc, bcc, hid: hidAddress } = addressesOf(input)
  const all = [...to, ...cc, ...bcc]
  const { seen, answers } = answeredOf(verb, input, look)
  const { thread, hid: hidThread } = threadOf(answers, seen)
  const body = bodyOf(input, BODY_FIELD[verb])
  const message = body.text.trim() === '' ? null : shownMessage(body.text)
  const subject = withoutHidden(textOf(input, 'subject') ?? '')
  const shown = answers ? replyingTo(seen, thread, addressShown(verb, input, all)) : null
  const hid = [hidAddress, message?.hid === true, subject.hid, hidThread, shown?.hid === true].some(Boolean)
  const leftOut = answers && leavesOutSender(seen, all, input.replyAll === true)
  const problems = [...problemsOf(body, all, hid, message?.cut === true), ...(leftOut ? [LEFT_OUT] : [])]
  const answered = answeredFact(verb, answers, seen, thread)
  const email: PlainEmail = {
    to,
    cc,
    bcc,
    subject: subjectOf(spec, subject.text, thread),
    thread,
    answered: seen === null ? null : answered,
    attachments: attachmentNames(input),
    signature: input.includeSignature === true,
  }
  return { all, seen, body, message, problems, email, answered, replying: shown?.replying ?? null }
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
  const { all, seen, body, message, problems, email, replying } = content
  const notes = [...factsOf(verb, input, content), ...wideFacts(verb, content)]
  return {
    ...(replying === null ? {} : { replying }),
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
