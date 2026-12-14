import { plainLine, withoutHidden, type PlainEmail, type RequestPlain } from '@seti/shared'
import { looksLikeSend, readCliSend, type CliMessage } from './cli-send.js'
import { lineArgs } from './command-argv.js'
import { shownMessage } from './plain-message.js'

/** The Ask rule that marks a command as a sender, and how many words at its start name it. */
export interface Sender {
  rule: string
  lead: number
}

/** The most characters an edited message may have; a command line holds no limit of its own. */
const MESSAGE_MAX = 100_000
/** A word of a rule's command prefix: no pattern, quote or other shell character. */
const PREFIX_WORD = /^[\w@%+=,./:-]+$/

/** A rule's pattern without its trailing wildcard: `chat-cli send:*` reads as `chat-cli send`. */
function withoutWildcard(pattern: string): string {
  const bare = pattern.endsWith(':*') ? pattern.slice(0, -2) : pattern
  return bare.endsWith('*') ? bare.slice(0, -1) : bare
}

/** The words a Bash rule's pattern starts with, which name the command it marks. */
function prefixOf(rule: string): string[] {
  const content = rule.startsWith('Bash(') && rule.endsWith(')') ? rule.slice(5, -1) : ''
  return withoutWildcard(content)
    .split(' ')
    .filter((word) => word !== '')
}

/**
 * The sender an Ask rule names: a Bash rule with a literal command prefix, as in
 * `Bash(chat-cli send:*)` or `Bash(chat-cli send *)`; null for one with no prefix or a pattern.
 */
export function senderOf(rule: string): Sender | null {
  const words = prefixOf(rule)
  return words.length > 0 && words.every((word) => PREFIX_WORD.test(word)) ? { rule, lead: words.length } : null
}

const plural = (n: number) => (n === 1 ? 'other' : 'others')

function emailOf(reading: CliMessage): PlainEmail | null {
  const of = (role: string) => reading.recipients.filter((one) => one.role === role).map((one) => one.value)
  if (reading.subject === null || !reading.recipients.some((one) => one.value.includes('@'))) {
    return null
  }
  return {
    to: of('to'),
    cc: of('cc'),
    bcc: of('bcc'),
    subject: plainLine(reading.subject.value, 300),
    thread: null,
    answered: null,
    attachments: [],
    signature: false,
  }
}

/** The plain words of a command read as a message: who, the text to edit and how Seti read it. */
function readWords(name: string, reading: CliMessage, sender: Sender): RequestPlain {
  const [first] = reading.recipients
  const rest = reading.recipients.length - 1
  const more = rest > 0 ? ` and ${String(rest)} ${plural(rest)}` : ''
  const who = plainLine(first?.value ?? '', 60) + more
  const message = shownMessage(reading.body.value)
  const email = emailOf(reading)
  const titled =
    email === null && reading.subject !== null ? [`subject: "${plainLine(reading.subject.value, 40)}"`] : []
  const hid = message.hid || reading.recipients.some((one) => withoutHidden(one.value).hid)
  const others = reading.others.length === 0 ? [] : [`Also: ${plainLine(reading.others.join(' '), 120)}`]
  const notes = [...titled, ...others, ...(hid ? ['Hidden characters removed here'] : [])]
  return {
    actions: [{ text: `${name} to ${who}`, title: null, quoted: false }],
    note: notes.length === 0 ? null : notes.join('. '),
    warn: hid,
    quick: false,
    message: message.text,
    sends: true,
    edit: {
      field: 'command',
      max: MESSAGE_MAX,
      broadcasts: false,
      subject: null,
      html: null,
      simplifies: false,
      argv: { ...reading.body, rule: sender.rule, lead: sender.lead },
    },
    email,
    others: 0,
    steps: null,
    accounted: true,
    reading: `Read as a message to ${who}; your Ask rule ${plainLine(sender.rule, 60)} marks this command as a sender`,
  }
}

/**
 * A command an Ask rule of the user's marks as a sender, in plain words: read as a message when
 * it is one plain program call whose conventional flags name the message and who gets it, so its
 * message can be edited in place; else, when it still names a message and a recipient by flag,
 * its name with one line that says why not; else null, so it gets the words any command gets.
 */
export function plainCliSend(command: string, sender: Sender): RequestPlain | null {
  const args = lineArgs(command)
  const values = args.words?.map((word) => word.value) ?? []
  const name = plainLine(prefixOf(sender.rule).join(' '), 60)
  const reading = args.why === null ? readCliSend(values, sender.lead) : { read: false as const, why: args.why }
  if (reading.read) {
    return readWords(name, reading, sender)
  }
  if (!looksLikeSend(command)) {
    return null
  }
  return {
    actions: [{ text: `Run ${name}`, title: null, quoted: false }],
    note: null,
    warn: false,
    quick: false,
    message: null,
    sends: false,
    edit: null,
    email: null,
    others: 0,
    steps: null,
    accounted: false,
    reading: `Not read as a message, so its text cannot be edited here: ${reading.why}`,
  }
}
