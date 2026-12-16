import { REDACTED } from './scrub-session.js'
import { credentialFindings, redactCredentials } from './scrub.js'
import { bare, credentialPath } from './sensitive-paths.js'

/** What Seti keeps out of the notes it writes: personal contact details, secrets and their files. */
export type SensitiveKind = 'phone number' | 'email address' | 'secret' | 'credential path'

/** One value in a line, with the key that names the same value wherever it is written. */
export interface SensitiveSpan {
  kind: SensitiveKind
  start: number
  end: number
  key: string
}

/** What a line says in place of each kind once its value is out. */
const PLACEHOLDER: Record<SensitiveKind, string> = {
  'phone number': 'the phone number',
  'email address': 'the email address',
  secret: 'the secret',
  'credential path': 'the credential file',
}

function keyOf(kind: SensitiveKind, value: string): string {
  if (kind === 'phone number') {
    return `phone:${value.replace(/\D/g, '')}`
  }
  return kind === 'email address' ? `email:${value.toLowerCase()}` : `${kind}:${value}`
}

const span = (kind: SensitiveKind, start: number, value: string): SensitiveSpan => ({
  kind,
  start,
  end: start + value.length,
  key: keyOf(kind, value),
})

/** Not inside an id, issue, path, port, version, URL or longer number. */
const LEAD = String.raw`(?<![\w#/.:@=+-])`
const TAIL = String.raw`(?![\w/@]|[.:-]?\d)`
const PHONE_SHAPES = [
  String.raw`\+\d{1,3}(?:[ .-]?\(?\d{1,4}\)?){2,5}`,
  String.raw`\(?0\d{1,4}\)?(?:[ -]\d{2,4}){2,4}`,
  String.raw`0 \(?\d{3}\)?(?: \d{2,4}){2,3}`,
  String.raw`0[1-9]\d{8,9}`,
  String.raw`\(\d{3}\) ?\d{3}-\d{4}`,
  String.raw`\d{3}([ .-])\d{3}\1\d{4}`,
]
const PHONE = new RegExp(`${LEAD}(?:${PHONE_SHAPES.join('|')})${TAIL}`, 'g')
const PHONE_WORDS = String.raw`phone|tel|telephone|mobile|cell|whatsapp|sms|fax|hotline|call`
/** A phone word, then at most a label such as `number`, `:` or `on`, right before the digits. */
const PHONE_WORD = new RegExp(
  String.raw`\b(?:${PHONE_WORDS})\b(?:\s{0,3}(?:number|no\.|nr\.?))?(?:\s{0,3}(?:[:#=-]|on|at|is))?\s{0,3}`,
  'gi',
)
const PHONE_AFTER_WORD = new RegExp(`^\\+?\\(?\\d[\\d ().-]{5,18}\\d${TAIL}`)
/** A match that is only a date, such as `2026-12-15` or `15.12.2026`. */
const DATE = /^\s{0,4}(?:\d{4}[-./]\d{1,2}[-./]\d{1,2}|\d{1,2}[-./]\d{1,2}[-./]\d{4})\s{0,4}$/
/** File modes such as `0644 0600 0755`, which share the shape of a local number. */
const MODES = /^0[0-7]{3}(?: 0[0-7]{3})+$/
/** A word that numbers a record rather than a line, such as `ticket 202-612-1600`. */
const RECORD = /\b(?:ticket|issue|order|invoice|case|ref|build|run|job|pr|id)\s{0,3}(?:no\.|#)?\s{0,3}$/i
/** A chat link that carries a phone number, such as `wa.me/<number>`. */
const CHAT_LINK = /\b(?:wa\.me\/|whatsapp\.com\/send\/?\?phone=)(\+?\d{7,15})\b/gi

const digits = (text: string) => text.replace(/\D/g, '').length

function phoneSpans(line: string): SensitiveSpan[] {
  const found: SensitiveSpan[] = []
  const add = (start: number, text: string, least: number) => {
    const count = digits(text)
    if (count >= least && count <= 15 && !DATE.test(text) && !MODES.test(text)) {
      found.push(span('phone number', start, text))
    }
  }
  for (const match of line.matchAll(PHONE)) {
    if (!RECORD.test(line.slice(Math.max(0, match.index - 24), match.index))) {
      add(match.index, match[0], match[0].startsWith('+') ? 8 : 9)
    }
  }
  for (const match of line.matchAll(CHAT_LINK)) {
    const number = match[1] ?? ''
    add(match.index + match[0].length - number.length, number, 7)
  }
  for (const word of line.matchAll(PHONE_WORD)) {
    const at = word.index + word[0].length
    const number = PHONE_AFTER_WORD.exec(line.slice(at))
    if (number !== null) {
      add(at, number[0], 7)
    }
  }
  return found
}

const EMAIL = /(?<![\w.%+/-])[\w.%+-]{1,64}@[a-z\d-]{1,63}(?:\.[a-z\d-]{1,63}){0,8}\.[a-z]{2,24}\b(?![/@\w-]|:\S)/gi
/** A login an ssh-like command names, which reads like an address but reaches a host. */
const LOGIN = /\b(?:ssh|scp|sftp|rsync|mosh)(?:\s{1,4}-\S{1,40}(?:\s{1,4}\d{1,5})?){0,4}\s{1,4}$/
const NO_REPLY = /no-?reply/i

function emailSpans(line: string): SensitiveSpan[] {
  return [...line.matchAll(EMAIL)]
    .filter((match) => !NO_REPLY.test(match[0]) && !LOGIN.test(line.slice(Math.max(0, match.index - 80), match.index)))
    .map((match) => span('email address', match.index, match[0]))
}

/** A secret named by the word that ends its name, with a value that mixes letters and digits. */
const SECRET_KEY = String.raw`(?:passw(?:or)?d|pwd|secret|token|(?:api|access|private|secret|account)[_-]?key|client[_-]?secret)`
const SECRET_VALUE = String.raw`(?=[^\s"'\x60,;]*\d)(?=[^\s"'\x60,;]*[a-z])[^\s"'\x60,;$<{~/.][^\s"'\x60,;]{7,256}`
const NAMED_SECRET = new RegExp(
  String.raw`(?<![\w.-])[\w.-]{0,64}?${SECRET_KEY}\b["']?\s{0,4}[:=]\s{0,4}["']?(${SECRET_VALUE})`,
  'gi',
)
const BEARER = /\bbearer\s+([\w.~+/=-]{16,})/gi
/** A password said in words, such as `the password is <value>`. */
const PASSWORD_IS = new RegExp(
  String.raw`\b(?:passw(?:or)?d|pwd|passphrase)\s{1,4}(?:is|was)\s{1,4}["'\x60]?(${SECRET_VALUE})`,
  'gi',
)
/** An incoming webhook URL, whose path is the secret that lets anyone post. */
const WEBHOOK =
  /(https?:\/\/(?:hooks\.slack\.com\/(?:services|workflows|triggers)|(?:\w+\.)?discord(?:app)?\.com\/api\/webhooks)\/[\w/-]{8,})/gi

const groupSpans = (kind: SensitiveKind, line: string, pattern: RegExp): SensitiveSpan[] =>
  [...line.matchAll(pattern)].map((match) => {
    const value = match[1] ?? ''
    return span(kind, match.index + match[0].lastIndexOf(value), value)
  })

/** A list marker or an opening backtick, which an env line may sit behind in a note. */
const NOTE_LEAD = /^\s{0,8}(?:(?:[-*+]|\d{1,3}[.)])\s{1,4})?`?/
const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`)

/** The values the credential scrub would redact in a line, found by lining up its redacted text. */
function credentialSpans(line: string): SensitiveSpan[] {
  const lead = NOTE_LEAD.exec(line)?.[0] ?? ''
  const body = line.slice(lead.length)
  const parts = redactCredentials(body).split(REDACTED)
  if (parts.length === 1) {
    return credentialFindings(body).length > 0 ? [span('secret', lead.length, body)] : []
  }
  const values = new RegExp(`^${parts.map(escaped).join('([\\s\\S]+?)')}$`).exec(body)
  if (values === null) {
    return [span('secret', lead.length, body)]
  }
  const found: SensitiveSpan[] = []
  let at = lead.length + (parts[0] ?? '').length
  values.slice(1).forEach((value, i) => {
    found.push(span('secret', at, value))
    at += value.length + (parts[i + 1] ?? '').length
  })
  return found
}

const PATH_TOKEN = /[^\s`'"()<>[\]{},;|*]+/g

const pathSpans = (line: string): SensitiveSpan[] =>
  [...line.matchAll(PATH_TOKEN)]
    .filter((match) => credentialPath(match[0]))
    .map((match) => span('credential path', match.index, bare(match[0])))

/** Every value of a line that is a contact, a secret or a credential path, in line order. */
export function sensitiveSpans(line: string): SensitiveSpan[] {
  const found = [
    ...credentialSpans(line),
    ...groupSpans('secret', line, NAMED_SECRET),
    ...groupSpans('secret', line, BEARER),
    ...groupSpans('secret', line, PASSWORD_IS),
    ...groupSpans('secret', line, WEBHOOK),
    ...phoneSpans(line),
    ...emailSpans(line),
    ...pathSpans(line),
  ].sort((a, b) => (a.start === b.start ? b.end - a.end : a.start - b.start))
  const kept: SensitiveSpan[] = []
  for (const one of found) {
    if ((kept.at(-1)?.end ?? 0) <= one.start) {
      kept.push(one)
    }
  }
  return kept
}

/** The key of every sensitive value in a text. */
export function sensitiveKeys(text: string): Set<string> {
  return new Set(text.split('\n').flatMap((line) => sensitiveSpans(line).map((one) => one.key)))
}

const KIND_ORDER: readonly SensitiveKind[] = ['phone number', 'email address', 'secret', 'credential path']

/** The kinds of the values in a text that `chosen` picks, each once, in a fixed order. */
export function sensitiveKinds(text: string, chosen: (one: SensitiveSpan) => boolean = () => true): SensitiveKind[] {
  const kinds = new Set(
    text
      .split('\n')
      .flatMap((line) => sensitiveSpans(line))
      .filter(chosen)
      .map((one) => one.kind),
  )
  return KIND_ORDER.filter((kind) => kinds.has(kind))
}

/** Words that still carry a note once its values, source tags and markup are out. */
const MEANING_WORDS = 3

function meaningful(line: string): boolean {
  let rest = line.replace(/\[[^\]\n]{0,200}\]/g, ' ')
  for (const placeholder of Object.values(PLACEHOLDER)) {
    rest = rest.replaceAll(placeholder, ' ')
  }
  return (rest.match(/[a-z]{2,}/gi) ?? []).length >= MEANING_WORDS
}

/** A line with the values `chosen` picks named by what they were, and whether any was. */
export function replaceValues(
  line: string,
  chosen: (one: SensitiveSpan) => boolean = () => true,
): { text: string; replaced: number; kept: number } {
  const found = sensitiveSpans(line)
  const picked = found.filter(chosen)
  let text = line
  for (const one of picked.toReversed()) {
    text = `${text.slice(0, one.start)}${PLACEHOLDER[one.kind]}${text.slice(one.end)}`
  }
  return { text, replaced: picked.length, kept: found.length - picked.length }
}

/** A text with each contact, secret and credential path named by what it was in its place. */
export const replaceSensitive = (text: string): string =>
  text
    .split('\n')
    .map((line) => replaceValues(line).text)
    .join('\n')

/**
 * A line without the values `chosen` picks, each named by what it was; null when every value it
 * held was picked and too little is left to mean anything. A line with none comes back as it was.
 */
export function withoutSensitive(line: string, chosen?: (one: SensitiveSpan) => boolean): string | null {
  const out = replaceValues(line, chosen)
  if (out.replaced === 0) {
    return line
  }
  return out.kept > 0 || meaningful(out.text) ? out.text : null
}
