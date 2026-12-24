import { cutBefore, withoutHidden } from '@seti/shared'
import { readHtml } from '../policy/email-html.js'
import { redactSecrets } from '../scrub.js'

/** The most of a message's text a read keeps: its excerpt's cap, with room for quoted lines. */
export const TEXT_KEPT = 6000
/** How much of the text Seti redacts before it cuts, so no secret is cut in half and kept. */
const REDACTED_SPAN = 12_000
/** The most of an HTML body Seti reads for its visible text. */
const HTML_READ = 60_000
const HTML_TAG = /<\/?[a-z][a-z0-9-]*(?:\s[^<>]*)?\/?>/i
const ENTITIES: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }

/** The start of a message's text as Seti keeps it, whether it held hidden characters or more. */
export interface SeenText {
  text: string
  hid: boolean
  cut: boolean
}

/** The first of `names` the record holds as text, in that order, its keys read in any case. */
export function pickFirst(record: Record<string, unknown>, names: readonly string[]): string | null {
  const keys = new Map(Object.keys(record).map((key) => [key.toLowerCase(), key]))
  for (const name of names) {
    const key = keys.get(name)
    const value = key === undefined ? undefined : record[key]
    if (typeof value === 'string' && value.trim() !== '') {
      return value
    }
  }
  return null
}

/** Gmail's snippet with the HTML entities it carries turned back into characters. */
const unescaped = (snippet: string) =>
  snippet.replace(/&(?:#(\d{1,6})|([a-z]{2,4}));/gi, (whole, code: string | undefined, name: string | undefined) => {
    if (code !== undefined) {
      const point = Number(code)
      return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : whole
    }
    return ENTITIES[(name ?? '').toLowerCase()] ?? whole
  })

const fromSnippet = (snippet: string | null) => (snippet === null ? null : unescaped(snippet))

/** A body as its readers see it: its visible text when it holds HTML tags anywhere. */
const shownBody = (body: string) => (HTML_TAG.test(body) ? readHtml(body.slice(0, HTML_READ)).visible : body)

/**
 * The start of a message's text: its plain body, by priority plaintextBody, textBody, then body,
 * read as text when it holds HTML; its snippet only when it has no body field, since a snippet
 * may be preheader text the body never shows. Hidden characters out, secrets redacted, then cut.
 */
export function seenTextOf(record: Record<string, unknown>): SeenText | null {
  const body = pickFirst(record, ['plaintextbody', 'textbody', 'body'])
  const snippet = pickFirst(record, ['snippet'])
  const raw = body === null ? fromSnippet(snippet) : shownBody(body)
  if (raw === null || raw.trim() === '') {
    return null
  }
  const shown = withoutHidden(raw.slice(0, REDACTED_SPAN))
  const text = redactSecrets(shown.text)
  return { text: text.slice(0, cutBefore(text, TEXT_KEPT)), hid: shown.hid, cut: text.length > TEXT_KEPT }
}
