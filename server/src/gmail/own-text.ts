import { emailHtml } from '@seti/shared'
import { htmlDiffers, readHtml } from '../policy/email-html.js'
import { MailFailure } from './message.js'
import { inertHtml } from './sanitize.js'

/** The reply's own text in both forms, as the user approved it and Seti made it safe. */
export interface OwnText {
  html: string
  text: string
  /** Whether the text part was taken from the HTML because the call's `body` did not match it. */
  textDerived: boolean
}

/** What the HTML holds besides images, which only the call's own inline attachments may add. */
const hiddenText = (hidden: readonly string[]) => hidden.filter((one) => !one.includes('image'))

/**
 * The new text: the call's `htmlBody` made inert with plain CSS, no remote image and only the
 * call's own inline images (`cids`), else the HTML of `body`. The text part is `body` when it
 * says what the HTML shows, else the HTML's visible text. HTML Seti cannot make safe falls back
 * to `body`; with no `body` the reply is refused.
 */
export function ownText(body: string | null, htmlBody: string | null, cids: ReadonlySet<string>): OwnText {
  if (htmlBody === null) {
    const text = body ?? ''
    return { html: emailHtml(text), text, textDerived: false }
  }
  const images = new Map([...cids].map((cid) => [cid, cid]))
  const html = inertHtml(htmlBody, { images, remoteImages: false, keepClass: false, css: 'plain' })
  if (html === null) {
    if (body === null) {
      throw new MailFailure('too_large')
    }
    return { html: emailHtml(body), text: body, textDerived: false }
  }
  const read = readHtml(html)
  const matches = body !== null && htmlDiffers(body, { ...read, hidden: hiddenText(read.hidden) }) === null
  return matches ? { html, text: body, textDerived: false } : { html, text: read.text, textDerived: true }
}

/** The signature's text and inert HTML; null when it is empty or cannot be made safe. */
export function signatureParts(signature: string): { html: string; text: string } | null {
  const html = inertHtml(signature, { images: new Map(), remoteImages: true, keepClass: false, css: 'quoted' })
  if (html === null || html.trim() === '') {
    return null
  }
  return { html, text: readHtml(html).text }
}
