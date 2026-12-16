import { REDACTED } from './scrub-session.js'
import { credentialFindings, redactCredentials } from './scrub.js'

/** What Seti keeps out of the notes it writes: personal contact details, secrets and their files. */
export type SensitiveKind = 'phone number' | 'email address' | 'secret' | 'credential path'

interface Span {
  kind: SensitiveKind
  start: number
  end: number
}

/** What a line says in place of each kind once its value is out. */
const PLACEHOLDER: Record<SensitiveKind, string> = {
  'phone number': 'the phone number',
  'email address': 'the email address',
  secret: 'the secret',
  'credential path': 'the credential file',
}

/** Not inside an id, issue, path, port, version, URL or longer number. */
const LEAD = String.raw`(?<![\w#/.:@=+-])`
const TAIL = String.raw`(?![\w/@]|[.:-]?\d)`
const PHONE_SHAPES = [
  String.raw`\+\d{1,3}(?:[ .-]?\(?\d{1,4}\)?){2,5}`,
  String.raw`\(?0\d{1,4}\)?(?:[ -]\d{2,4}){2,4}`,
  String.raw`\(\d{3}\) ?\d{3}-\d{4}`,
  String.raw`\d{3}-\d{3}-\d{4}`,
]
const PHONE = new RegExp(`${LEAD}(?:${PHONE_SHAPES.join('|')})${TAIL}`, 'g')
const PHONE_WORD = /\b(?:phone|tel|telephone|mobile|cell|whatsapp|sms|fax|hotline|call)\b[^\n\d#+(]{0,12}/gi
const PHONE_AFTER_WORD = new RegExp(`^\\+?\\(?\\d[\\d ().-]{5,18}\\d${TAIL}`)
const DATE = /\d{4}[-./]\d{1,2}[-./]\d{1,2}|\d{1,2}[-./]\d{1,2}[-./]\d{4}/

const digits = (text: string) => text.replace(/\D/g, '').length

function phoneSpans(line: string): Span[] {
  const found: Span[] = []
  const add = (start: number, text: string, least: number) => {
    const count = digits(text)
    if (count >= least && count <= 15 && !DATE.test(text)) {
      found.push({ kind: 'phone number', start, end: start + text.length })
    }
  }
  for (const match of line.matchAll(PHONE)) {
    add(match.index, match[0], match[0].startsWith('+') ? 8 : 9)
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

const EMAIL = /(?<![\w.%+/:-])[\w.%+-]{1,64}@[a-z\d-]{1,63}(?:\.[a-z\d-]{1,63}){0,8}\.[a-z]{2,24}\b(?![:/@\w-])/gi

const spansOf = (kind: SensitiveKind, line: string, pattern: RegExp, group = 0): Span[] =>
  [...line.matchAll(pattern)].map((match) => {
    const text = match[group] ?? ''
    const start = match.index + match[0].lastIndexOf(text)
    return { kind, start, end: start + text.length }
  })

/** A secret named by the word before it, with a value that mixes letters and digits. */
const SECRET_KEY = String.raw`(?:passw(?:or)?d|pwd|secret|token|(?:api|access|private)[_-]?key|client[_-]?secret)`
const SECRET_VALUE = String.raw`(?=[^\s"',;]*\d)(?=[^\s"',;]*[a-z])[^\s"',;$<{~/.][^\s"',;]{7,256}`
const NAMED_SECRET = new RegExp(String.raw`\b${SECRET_KEY}\b["']?\s{0,4}[:=]\s{0,4}["']?(${SECRET_VALUE})`, 'gi')
const BEARER = /\bbearer\s+([\w.~+/=-]{16,})/gi

/** Files that hold keys or credentials whatever folder they are in. */
const SECRET_FILES = [
  /^\.env(?:\.[\w-]{1,64})?$/i,
  /^(?:\.envrc|[._]netrc|\.pgpass|\.npmrc|\.pypirc|\.git-credentials|kubeconfig)$/i,
  /^id_(?:rsa|dsa|ecdsa|ed25519)$/i,
  /\.(?:pem|key|p12|pfx|jks|keystore|ppk|kdbx)$/i,
]
/** Env files that only show which names to fill in. */
const ENV_EXAMPLE = /^\.env\.(?:example|sample|template|dist)$/i
const secretFile = (name: string) => !ENV_EXAMPLE.test(name) && SECRET_FILES.some((rule) => rule.test(name))
/** Folders that hold nothing but keys or credentials, Seti's own among them. */
const SECRET_HOME = /^(?:\.aws|\.ssh|\.gnupg|\.kube)$/i
const SECRET_FOLDER = /^(?:credentials|dev-credentials|secrets)$/i
const SECRET_WORD = /token|secret|credential|passw(?:or)?d|api[-_]?key|private[-_]?key|service[-_]?account/i
const DATA_EXTENSION = /^[^.]+(?:\.(?:txt|json|ya?ml|toml|ini|cfg|conf|env|token|secret|key))?$/i
/** Folders of source code, docs and tests, whose names describe code rather than hold secrets. */
const CODE_FOLDER = /^(?:src|lib|test|tests|__tests__|spec|packages|node_modules|docs)$/
const PATH_TOKEN = /[^\s`'"()<>[\]{},;|*]+/g

/** A token without the sentence punctuation after it. */
function bare(token: string): string {
  let end = token.length
  while (end > 0 && '.:!?'.includes(token.charAt(end - 1))) {
    end -= 1
  }
  return token.slice(0, end)
}

function credentialPath(token: string): boolean {
  const word = bare(token)
  if (word.startsWith('@') || word.includes('://')) {
    return false
  }
  const parts = word.split('/').filter((part) => part !== '' && part !== '~')
  const last = parts.at(-1) ?? ''
  const pathLike = word.includes('/') || /^[~.]/.test(word) || /\.\w+$/.test(word)
  if (last.length > 1 && secretFile(last) && (pathLike || last.startsWith('id_'))) {
    return true
  }
  if (!pathLike || parts.some((part) => SECRET_HOME.test(part))) {
    return pathLike
  }
  if (parts.some((part) => CODE_FOLDER.test(part))) {
    return false
  }
  return (
    parts.slice(0, -1).some((part) => SECRET_FOLDER.test(part)) || (SECRET_WORD.test(last) && DATA_EXTENSION.test(last))
  )
}

function pathSpans(line: string): Span[] {
  return [...line.matchAll(PATH_TOKEN)]
    .filter((match) => credentialPath(match[0]))
    .map((match) => {
      return { kind: 'credential path' as const, start: match.index, end: match.index + bare(match[0]).length }
    })
}

/** Every span of a line that holds a contact, a secret or a credential path, in line order. */
function spans(line: string): Span[] {
  const found = [
    ...phoneSpans(line),
    ...spansOf('email address', line, EMAIL),
    ...spansOf('secret', line, NAMED_SECRET, 1),
    ...spansOf('secret', line, BEARER, 1),
    ...pathSpans(line),
  ].sort((a, b) => (a.start === b.start ? b.end - a.end : a.start - b.start))
  const kept: Span[] = []
  for (const span of found) {
    if ((kept.at(-1)?.end ?? 0) <= span.start) {
      kept.push(span)
    }
  }
  return kept
}

/** The kinds of sensitive text in a text, each once, in a fixed order. */
export function sensitiveKinds(text: string): SensitiveKind[] {
  const kinds = new Set<SensitiveKind>()
  for (const line of text.split('\n')) {
    spans(line).forEach((span) => kinds.add(span.kind))
    if (credentialFindings(line).length > 0) {
      kinds.add('secret')
    }
  }
  return (['phone number', 'email address', 'secret', 'credential path'] as const).filter((kind) => kinds.has(kind))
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

/** A text with each contact, secret and credential path named by what it was in its place. */
export function replaceSensitive(text: string): string {
  return text
    .split('\n')
    .map((line) => {
      let out = line
      for (const span of spans(line).toReversed()) {
        out = `${out.slice(0, span.start)}${PLACEHOLDER[span.kind]}${out.slice(span.end)}`
      }
      return redactCredentials(out).replaceAll(REDACTED, PLACEHOLDER.secret)
    })
    .join('\n')
}

/**
 * A line without its contacts, secrets and credential paths, each named by what it was; null when
 * too little is left to mean anything. A line with none comes back as it was.
 */
export function withoutSensitive(line: string): string | null {
  const out = replaceSensitive(line)
  if (out === line) {
    return line
  }
  return meaningful(out) ? out : null
}
