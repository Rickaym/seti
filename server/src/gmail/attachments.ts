import type { ConnectorAttachment } from './args.js'
import { MailFailure, type QuotedImage } from './message.js'
import { headerSafe } from './mime-text.js'

/** The connector's own limit for the call's attachments together. */
const MAX_ATTACHMENTS = 25 * 1024 * 1024
const BASE64 = /^[A-Za-z0-9+/_-]*={0,2}$/
const MIME_TYPE = /^[a-z0-9][\w!#$&^.+-]{0,126}\/[a-z0-9][\w!#$&^.+-]{0,126}$/i
/** Types Seti never attaches: a nested message or multipart could carry headers of its own. */
const CONTAINER = /^(?:message|multipart)\//i

/** An attachment as the user sees it before the reply goes. */
export interface PlannedAttachment {
  name: string | null
  type: string
  size: number
  inline: boolean
}

/** One MIME part the reply attaches; `cid` is set for an inline image. */
export interface PlannedPart {
  content: Buffer
  contentType: string
  filename: string | false
  cid: string | null
}

/** A file name safe for its header; false for none, so no name is made up. */
function fileName(name: string): string | false {
  const safe = headerSafe(name).slice(0, 255)
  return safe === '' ? false : safe
}

function contentOf(one: ConnectorAttachment): Buffer {
  const clean = one.content.replace(/\s+/g, '')
  if (!BASE64.test(clean)) {
    throw new MailFailure('bad_attachment')
  }
  return Buffer.from(clean, 'base64')
}

function typeOf(one: ConnectorAttachment): string {
  const type = MIME_TYPE.test(one.mimeType ?? '') ? (one.mimeType ?? '').toLowerCase() : 'application/octet-stream'
  if (CONTAINER.test(type) || (one.inline === true && !type.startsWith('image/'))) {
    throw new MailFailure('bad_attachment')
  }
  return type
}

/**
 * The call's attachments as MIME parts, inline images as `cid:attN` by their position, as the
 * connector defines them. Refuses content that is not base64, an inline part that is not an
 * image, a nested message or multipart, and more than 25 MB in all.
 */
export function ownAttachments(list: readonly ConnectorAttachment[]): (PlannedPart & { view: PlannedAttachment })[] {
  let total = 0
  return list.map((one, at) => {
    const content = contentOf(one)
    const contentType = typeOf(one)
    total += content.byteLength
    if (total > MAX_ATTACHMENTS) {
      throw new MailFailure('too_large')
    }
    const filename = fileName(one.filename ?? '')
    const inline = one.inline === true
    const view = { name: filename === false ? null : filename, type: contentType, size: content.byteLength, inline }
    return { content, contentType, filename, cid: inline ? `att${String(at)}` : null, view }
  })
}

/** The original's inline images, named by the type their bytes show, never by the sender. */
export const quotedAttachments = (images: readonly QuotedImage[]): PlannedPart[] =>
  images.map((image, at) => ({
    content: image.content,
    contentType: `image/${image.type}`,
    filename: `image-${String(at + 1)}.${image.type === 'jpeg' ? 'jpg' : image.type}`,
    cid: image.cid,
  }))
