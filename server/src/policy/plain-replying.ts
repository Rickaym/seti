import { clip, oneLine, plainLine, withoutHidden, type PlainReplying } from '@seti/shared'
import { redactSecrets } from '../scrub.js'

/** The most characters of the answered message's text a request shows. */
export const EXCERPT_CHARS = 300
/** The most lines of it a request keeps; the page shows three. */
const EXCERPT_LINES = 4
const WHERE_CHARS = 120
const FROM_CHARS = 120
const AT_CHARS = 40

/** What a read said of the answered message, before Seti cleans and caps it. */
interface SeenReply {
  kind: PlainReplying['kind']
  where: string | null
  from: string | null
  fromHint: string | null
  at: string | null
  text: string | null
}

/**
 * Text other people wrote as a short plain excerpt: no hidden or control characters, secrets
 * redacted, blank lines and quoted history dropped, at most a few lines and EXCERPT_CHARS.
 */
export function excerptOf(text: string): string | null {
  const lines = redactSecrets(withoutHidden(text.replace(/\r\n?/g, '\n')).text)
    .split('\n')
    .map((line) => oneLine(line))
    .filter((line) => line !== '' && !line.startsWith('>'))
    .slice(0, EXCERPT_LINES)
  const excerpt = clip(lines.join('\n'), EXCERPT_CHARS)
  return excerpt === '' ? null : excerpt
}

const lineOf = (text: string | null, max: number) => {
  const line = text === null ? '' : plainLine(redactSecrets(withoutHidden(text).text), max)
  return line === '' ? null : line
}

const hides = (text: string | null) => text !== null && withoutHidden(text).hid

/**
 * The block a reply's request shows, and whether Seti removed hidden characters from what the
 * read said; null when the read named neither a sender nor any text.
 */
export function replyingOf(seen: SeenReply, fallback: string): { replying: PlainReplying; hid: boolean } | null {
  const from = lineOf(seen.from, FROM_CHARS)
  const excerpt = seen.text === null ? null : excerptOf(seen.text)
  if (from === null && excerpt === null) {
    return null
  }
  const replying: PlainReplying = {
    kind: seen.kind,
    where: lineOf(seen.where, WHERE_CHARS) ?? fallback,
    from,
    fromHint: from === null ? null : lineOf(seen.fromHint, FROM_CHARS),
    at: lineOf(seen.at, AT_CHARS),
    excerpt,
    cut: false,
  }
  return { replying, hid: [seen.where, seen.from, seen.at, seen.text].some(hides) }
}
