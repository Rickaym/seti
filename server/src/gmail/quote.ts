import { readHtml } from '../policy/email-html.js'
import type { QuotedImage } from './message.js'
import type { OwnText } from './own-text.js'
import { inertHtml } from './sanitize.js'

/** The quoted original's largest size, beyond which it is cut and marked. */
const MAX_QUOTE = 2 * 1024 * 1024
const CLIPPED = '[Message clipped]'
const QUOTE_STYLE = 'margin:0px 0px 0px 0.8ex;border-left:1px solid rgb(204,204,204);padding-left:1ex'

/** The answered message as the quote shows it. */
export interface QuoteSource {
  text: string | null
  html: string | null
  images: QuotedImage[]
  /** "On ..., Name <address> wrote:". */
  line: string
}

/** The quote in both forms, with the original's images it shows under their new ids. */
export interface Quote {
  text: string
  html: string
  images: QuotedImage[]
  clipped: boolean
}

export interface Bodies {
  text: string
  html: string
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
  const renamed = source.images.map((image, at) => ({ ...image, cid: `seti-quoted-${String(at)}` }))
  const images = new Map(source.images.map((image, at) => [image.cid, renamed[at]?.cid ?? '']))
  const html = inertHtml(source.html, { images, remoteImages: true, keepClass: true, css: 'quoted' })
  if (html === null || html.trim() === '' || bytes(html) > MAX_QUOTE) {
    return null
  }
  return { html, images: renamed.filter((image) => html.includes(`cid:${image.cid}`)) }
}

/** The text of HTML Seti made inert; '' when it is unusable. */
function htmlText(html: string | null): string {
  if (html === null) {
    return ''
  }
  const inert = inertHtml(html, { images: new Map(), remoteImages: false, keepClass: false, css: 'quoted' })
  return inert === null ? '' : readHtml(inert).text
}

/** The quote in both forms, null for an original with no body; unusable HTML is quoted as text. */
export function quoteOf(source: QuoteSource): Quote | null {
  const rich = quotedHtml(source)
  const whole = source.text ?? (rich === null ? htmlText(source.html) : readHtml(rich.html).text)
  if (whole.trim() === '' && rich === null) {
    return null
  }
  const text = cut(whole, MAX_QUOTE)
  const clipped = text !== whole
  const shown = clipped ? `${text}\n${CLIPPED}` : text
  return { text: shown, html: rich?.html ?? plainHtml(shown), images: rich?.images ?? [], clipped }
}

/**
 * The reply's text and HTML, joined by Seti from fragments each made safe on its own: the new
 * text, then the signature when given, then the quote under its "On ... wrote:" line.
 */
export function replyBodies(own: OwnText, signature: OwnSignature | null, quote: Quote | null, line: string): Bodies {
  const htmlParts = [`<div dir="ltr">${own.html}</div>`]
  const textParts = [own.text]
  if (signature !== null) {
    htmlParts.push(
      '<br clear="all"><div><br></div><span class="gmail_signature_prefix">-- </span><br>' +
        `<div dir="ltr" class="gmail_signature">${signature.html}</div>`,
    )
    textParts.push(`-- \n${signature.text}`)
  }
  if (quote !== null) {
    htmlParts.push(
      `<br><div class="gmail_quote"><div dir="ltr" class="gmail_attr">${escapeHtml(line)}<br></div>` +
        `<blockquote class="gmail_quote" style="${QUOTE_STYLE}">${quote.html}</blockquote></div>`,
    )
    textParts.push(`${line}\n\n${quoteLines(quote.text)}`)
  }
  return { text: textParts.join('\n\n'), html: htmlParts.join('') }
}

/** The signature as the reply carries it. */
export interface OwnSignature {
  html: string
  text: string
}
