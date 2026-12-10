/** An argument that holds part of a send: its index, a `--flag=` it keeps, and its text. */
interface CliArgument {
  word: number
  /** What stands before the value in the same argument, such as `--message=`; empty for none. */
  flag: string
  value: string
}

type Role = 'to' | 'cc' | 'bcc'

/** A command line read as a message: its text, subject and recipients by argument. */
export interface CliMessage {
  read: true
  body: CliArgument
  subject: CliArgument | null
  recipients: { role: Role; value: string }[]
  /** The command's other arguments after its name, as written, which the request shows. */
  others: string[]
}

export type CliReading = CliMessage | { read: false; why: string }

const BODY = new Set(['--message', '--body', '--text', '--msg', '--content', '-m'])
const BODY_FILE = new Set(['--body-file', '--message-file', '--text-file'])
const SUBJECT = new Set(['--subject', '--title'])
const TO = ['--to', '--recipient', '--chat', '--channel', '--phone', '--number', '--jid', '--user', '--group', '--room']
const RECIPIENT = new Map<string, Role>([...TO.map((flag) => [flag, 'to'] as const), ['--cc', 'cc'], ['--bcc', 'bcc']])

const knows = (flag: string) => BODY.has(flag) || BODY_FILE.has(flag) || SUBJECT.has(flag) || RECIPIENT.has(flag)

interface Flagged extends CliArgument {
  name: string
  /** The index of the flag itself when its value is the next argument; null when joined by `=`. */
  flagWord: number | null
}

/** The command's arguments after its name: flags Seti knows with their values, and the rest. */
interface Parsed {
  flagged: Flagged[]
  positional: CliArgument[]
  /** Whether a flag Seti does not know may take the next argument, so the rest cannot be placed. */
  unsure: boolean
  why: string | null
}

/** A flag Seti knows at `at`, as `--flag=value` or `--flag value`, and where reading goes on. */
function knownFlag(
  words: readonly string[],
  at: number,
): { flagged: Flagged | null; next: number; why: string | null } {
  const word = words[at] ?? ''
  const equals = word.startsWith('--') ? word.indexOf('=') : -1
  const name = equals === -1 ? word : word.slice(0, equals)
  if (!knows(name)) {
    return { flagged: null, next: at + 1, why: null }
  }
  if (equals !== -1) {
    const flagged = { name, word: at, flag: word.slice(0, equals + 1), value: word.slice(equals + 1), flagWord: null }
    return { flagged, next: at + 1, why: null }
  }
  const value = words[at + 1]
  if (value === undefined) {
    return { flagged: null, next: at + 1, why: `${name} has no value` }
  }
  return { flagged: { name, word: at + 1, flag: '', value, flagWord: at }, next: at + 2, why: null }
}

function parse(words: readonly string[], lead: number): Parsed {
  const parsed: Parsed = { flagged: [], positional: [], unsure: false, why: null }
  let at = lead
  while (at < words.length) {
    const word = words[at] ?? ''
    if (word === '--') {
      parsed.positional.push(...words.slice(at + 1).map((value, index) => ({ word: at + 1 + index, flag: '', value })))
      break
    }
    const known = knownFlag(words, at)
    if (known.why !== null) {
      return { ...parsed, why: known.why }
    }
    if (known.flagged !== null) {
      parsed.flagged.push(known.flagged)
    } else if (word.startsWith('-') && word.length > 1) {
      parsed.unsure ||= !word.includes('=')
    } else {
      parsed.positional.push({ word: at, flag: '', value: word })
    }
    at = known.next
  }
  return parsed
}

/** The one positional argument, when nothing makes its place unsure. */
const loneArgument = (parsed: Parsed): CliArgument | null =>
  !parsed.unsure && parsed.positional.length === 1 ? (parsed.positional[0] ?? null) : null

/** The argument that holds the message, or why none does. */
function bodyOf(parsed: Parsed, named: boolean): { body: CliArgument | null; why: string | null } {
  if (parsed.flagged.some((one) => BODY_FILE.has(one.name))) {
    return { body: null, why: 'the message is in a file, which Seti does not open' }
  }
  const bodies = parsed.flagged.filter((one) => BODY.has(one.name))
  if (bodies.length > 1) {
    return { body: null, why: 'it sets the message more than once' }
  }
  const body = bodies[0] ?? (named ? loneArgument(parsed) : null)
  return { body, why: body === null ? 'no argument holds the message' : null }
}

/** The lone positional argument as the recipient, when a flag holds the message. */
function positionalRecipient(parsed: Parsed): (CliArgument & { role: Role })[] {
  const lone = loneArgument(parsed)
  const flagged = parsed.flagged.some((one) => BODY.has(one.name))
  return flagged && lone !== null ? [{ ...lone, role: 'to' }] : []
}

/** The arguments after the command's name that the reading did not use, as written. */
function othersOf(words: readonly string[], lead: number, parsed: Parsed, used: readonly CliArgument[]): string[] {
  const taken = new Set([
    ...used.map((one) => one.word),
    ...parsed.flagged.flatMap((one) => (one.flagWord === null ? [] : [one.flagWord])),
  ])
  return words.flatMap((word, at) => (at < lead || taken.has(at) || word === '--' ? [] : [word]))
}

/** The flag a word of a command line names, as `--to` in `--to=ops`, `"--to"` or `-m`. */
const flagIn = (word: string) => word.replace(/^["']+/, '').split('=')[0] ?? ''

/**
 * Whether a command, as written, names both a message and a recipient by flag, so a reading that
 * stops still has something to say about why; a command with neither is no send to explain.
 */
export function looksLikeSend(command: string): boolean {
  const flags = command.split(/\s+/).map(flagIn)
  return flags.some((flag) => BODY.has(flag) || BODY_FILE.has(flag)) && flags.some((flag) => RECIPIENT.has(flag))
}

/**
 * Reads a sender's command line, the words after its first `lead` naming the command, by the
 * conventional flags: the message from `--message`, `--body`, `--text`, `--msg`, `--content` or
 * `-m`, recipients from `--to`, `--recipient`, `--chat`, `--channel`, `--phone`, `--number`,
 * `--jid`, `--user`, `--group`, `--room`, `--cc` and `--bcc`, and a subject from `--subject` or
 * `--title`. With no message flag, a lone positional argument is the message when a flag names
 * the recipient; with no recipient flag, it is the recipient when a flag holds the message. A
 * flag Seti does not know may take the next argument, so it then places no positional argument.
 */
export function readCliSend(words: readonly string[], lead: number): CliReading {
  const parsed = parse(words, lead)
  if (parsed.why !== null) {
    return { read: false, why: parsed.why }
  }
  const named = parsed.flagged.flatMap((one) => {
    const role = RECIPIENT.get(one.name)
    return role === undefined ? [] : [{ ...one, role }]
  })
  const { body, why } = bodyOf(parsed, named.length > 0)
  if (body === null) {
    return { read: false, why: why ?? 'no argument holds the message' }
  }
  const recipients = named.length > 0 ? named : positionalRecipient(parsed)
  if (recipients.length === 0 || recipients.some((one) => one.value.trim() === '')) {
    return { read: false, why: 'no argument names who receives it' }
  }
  if (body.value.trim() === '') {
    return { read: false, why: 'the message is empty' }
  }
  const subject = parsed.flagged.find((one) => SUBJECT.has(one.name)) ?? null
  const used = [body, ...recipients, ...(subject === null ? [] : [subject])]
  return {
    read: true,
    body: { word: body.word, flag: body.flag, value: body.value },
    subject: subject === null ? null : { word: subject.word, flag: subject.flag, value: subject.value },
    recipients: recipients.map((one) => ({ role: one.role, value: one.value })),
    others: othersOf(words, lead, parsed, used),
  }
}
