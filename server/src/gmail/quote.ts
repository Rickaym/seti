import { emailHtml } from '@seti/shared'
import { readHtml } from '../policy/email-html.js'
import type { QuotedImage } from './message.js'
import { inertHtml } from './sanitize.js'

/** The quoted original's largest size, beyond which it is cut and marked. */
const MAX_QUOTE = 2 * 1024 * 1024
const CLIPPED = '[Message clipped]'
const QUOTE_STYLE = 'margin:0px 0px 0px 0.8ex;border-left:1px solid rgb(204,204,204);padding-left:1ex'

/** The reply's own text, as the user approved it, and the signature to add. */
export interface OwnText {
  body: string | null
  htmlBody: string | null
  /** The signature's HTML as Gmail stores it; null for none. */
  signature: string | null
}

/** The answered message as the quote shows it. */
export interface QuoteSource {
  text: string | null
  html: string | null
  images: QuotedImage[]
  /** "On ..., Name <address> wrote:". */
  line: string
}

export interface Bodies {
  text: string
  html: string
  /** The original's inline images the quote shows, under their new content ids. */
  images: QuotedImage[]
  quoted: boolean
  clipped: boolean
}

const escapeHtml = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const bytes = (text: string) => Buffer.byteLength(text, 'utf8')

/** Text cut to at most `max` bytes on a character boundary. */
function cut(text: string, max: number): string {
  const buffer = Buffer.from(text, 'utf8')
  return buffer.byteLength <= max
    ? text
    : buffer
        .subarray(0, max)
        .toString('utf8')
        .replace(/\ufffd$/, '')
}

/** The answered text with each line marked as quoted, as Gmail's plain-text reply does. */
const quoteLines = (text: string) =>
  text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => (line === '' ? '>' : `> ${line}`))
    .join('\n')

const plainHtml = (text: string) => `<div dir="ltr">${escapeHtml(text).replace(/\r\n?|\n/g, '<br>')}</div>`

interface Rich {
  html: string
  images: QuotedImage[]
}

/** The original's HTML made inert with its images renamed; null when it has none or is unusable. */
function quotedHtml(source: QuoteSource): Rich | null {
  if (source.html === null) {
    return null
  }
  const renamed = new Map(source.images.map((image, at) => [image.cid, `seti-quoted-${String(at)}`]))
  let html: string
  try {
    html = inertHtml(source.html, renamed)
  } catch {
    return null
  }
  if (bytes(html) > MAX_QUOTE || html.trim() === '') {
    return null
  }
  const images = source.images
    .map((image, at) => ({ ...image, cid: `seti-quoted-${String(at)}` }))
    .filter((image) => html.includes(`cid:${image.cid}`))
  return { html, images }
}

function htmlText(html: string | null): string {
  try {
    return html === null ? '' : readHtml(html).text
  } catch {
    return ''
  }
}

interface Quote extends Rich {
  text: string
  clipped: boolean
}

/** The quote in both forms; an original whose HTML cannot be quoted is quoted from its text. */
function quoteOf(source: QuoteSource): Quote | null {
  const rich = quotedHtml(source)
  const whole = source.text ?? htmlText(rich?.html ?? source.html)
  if (whole.trim() === '' && rich === null) {
    return null
  }
  const text = cut(whole, MAX_QUOTE)
  const clipped = text !== whole
  const shown = clipped ? `${text}\n${CLIPPED}` : text
  return {
    text: shown,
    html: rich?.html ?? plainHtml(shown),
    images: rich?.images ?? [],
    clipped,
  }
}

/** The reply's text and HTML: the new text, then the signature when given, then the quote. */
export function replyBodies(own: OwnText, source: QuoteSource): Bodies {
  const html = own.htmlBody ?? emailHtml(own.body ?? '')
  const text = own.body ?? readHtml(own.htmlBody ?? '').text
  const signature = own.signature === null ? null : inertHtml(own.signature)
  const htmlParts = [`<div dir="ltr">${html}</div>`]
  const textParts = [text]
  if (signature !== null && signature.trim() !== '') {
    htmlParts.push(
      '<br clear="all"><div><br></div><span class="gmail_signature_prefix">-- </span><br>' +
        `<div dir="ltr" class="gmail_signature">${signature}</div>`,
    )
    textParts.push(`-- \n${readHtml(signature).text}`)
  }
  const quote = quoteOf(source)
  if (quote !== null) {
    htmlParts.push(
      `<br><div class="gmail_quote"><div dir="ltr" class="gmail_attr">${escapeHtml(source.line)}<br></div>` +
        `<blockquote class="gmail_quote" style="${QUOTE_STYLE}">${quote.html}</blockquote></div>`,
    )
    textParts.push(`${source.line}\n\n${quoteLines(quote.text)}`)
  }
  return {
    text: textParts.join('\n\n'),
    html: htmlParts.join(''),
    images: quote?.images ?? [],
    quoted: quote !== null,
    clipped: quote?.clipped ?? false,
  }
}
