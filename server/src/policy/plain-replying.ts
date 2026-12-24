import { cutBefore, oneLine, plainLine, withoutHidden, type PlainReplying } from '@seti/shared'
import { redactSecrets } from '../scrub.js'

/** The most characters of the answered message's text a request keeps, enough for most whole. */
export const EXCERPT_CHARS = 4000
/** How far back from the cap a cut looks for a space, so it ends on a whole word. */
const WORD_BACK = 200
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
  /** Whether the read's text was already cut short before Seti saw the rest. */
  cut?: boolean
}

/** The text cut to EXCERPT_CHARS at a word's end when it is longer, no character split. */
function capped(text: string): { text: string; cut: boolean } {
  if (text.length <= EXCERPT_CHARS) {
    return { text, cut: false }
  }
  const at = cutBefore(text, EXCERPT_CHARS)
  const space = text.slice(0, at).search(/\s\S*$/)
  const end = space > at - WORD_BACK ? space : at
  return { text: text.slice(0, end).trimEnd(), cut: true }
}

/** The lines with no run of blank ones, none first or last, so paragraphs stay apart once. */
const paragraphs = (lines: readonly string[]) =>
  lines
    .filter((line, i) => line !== '' || (i > 0 && lines[i - 1] !== ''))
    .join('\n')
    .trim()

/**
 * Text other people wrote as a plain excerpt with its line breaks and paragraphs: no hidden or
 * control characters, secrets redacted before any cut, quoted history dropped, at most
 * EXCERPT_CHARS, and whether it was cut there or before Seti saw it.
 */
export function excerptOf(text: string, before = false): { text: string; cut: boolean } | null {
  const lines = redactSecrets(withoutHidden(text.replace(/\r\n?/g, '\n')).text)
    .split('\n')
    .map((line) => oneLine(line))
    .filter((line) => !line.startsWith('>'))
  const excerpt = capped(paragraphs(lines))
  return excerpt.text === '' ? null : { text: excerpt.text, cut: excerpt.cut || before }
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
  const excerpt = seen.text === null ? null : excerptOf(seen.text, seen.cut === true)
  if (from === null && excerpt === null) {
    return null
  }
  const replying: PlainReplying = {
    kind: seen.kind,
    where: lineOf(seen.where, WHERE_CHARS) ?? fallback,
    from,
    fromHint: from === null ? null : lineOf(seen.fromHint, FROM_CHARS),
    at: lineOf(seen.at, AT_CHARS),
    excerpt: excerpt?.text ?? null,
    cut: excerpt?.cut === true,
  }
  return { replying, hid: [seen.where, seen.from, seen.at, seen.text].some(hides) }
}
