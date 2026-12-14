import { redactCredentials } from './scrub.js'

/** Characters kept before the first match, and the snippet's length, as find in one agent keeps. */
const SNIPPET_LEAD = 60
const SNIPPET_LENGTH = 200
const ELLIPSIS = '...'
const WORD = String.raw`[\p{L}\p{N}_]`

/** One line, as the index folds text, with runs too long to be words dropped as it drops them. */
const folded = (text: string) =>
  text
    .replace(/\S{200,}/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/gu, String.raw`\$&`)

/** Each token as a whole word, the last one also as the start of a longer word. */
function tokenPattern(tokens: readonly string[]): RegExp | null {
  const words = tokens.filter((token) => token !== '')
  if (words.length === 0) {
    return null
  }
  const last = words.length - 1
  const wordEnd = `(?!${WORD})`
  const alternatives = words
    .map((token, index) => escaped(token) + (index === last ? '' : wordEnd))
    .toSorted((a, b) => b.length - a.length)
  return new RegExp(`(?<!${WORD})(?:${alternatives.join('|')})`, 'giu')
}

export interface Snippet {
  snippet: string
  matches: [number, number][]
}

/**
 * A short stretch of the message around its first matched word, credentials redacted while the
 * text still has its line breaks, with where each query word sits in it; the opening of the
 * message when no word is found.
 */
export function conversationSnippet(text: string, tokens: readonly string[]): Snippet {
  const clean = folded(redactCredentials(text))
  const pattern = tokenPattern(tokens)
  const first = pattern === null ? -1 : clean.search(pattern)
  const start = Math.max(0, first - SNIPPET_LEAD)
  const end = Math.min(clean.length, start + SNIPPET_LENGTH)
  const lead = start > 0 ? ELLIPSIS : ''
  const snippet = `${lead}${clean.slice(start, end)}${end < clean.length ? ELLIPSIS : ''}`
  if (pattern === null) {
    return { snippet, matches: [] }
  }
  const body = clean.slice(start, end)
  const matches = [...body.matchAll(pattern)].map((match): [number, number] => [
    lead.length + match.index,
    lead.length + match.index + match[0].length,
  ])
  return { snippet, matches }
}
