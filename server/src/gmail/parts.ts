import { isRecord } from '@seti/shared'
import type { Json } from './http.js'

/** One part of a Gmail `format=full` payload, as far as Seti reads it. */
export interface GmailPart {
  mimeType: string
  headers: Map<string, string>
  filename: string
  size: number | null
  /** The part's content, base64url as the API gives it, when it came inline. */
  data: string | null
  /** The id to fetch the content with, when it did not come inline. */
  attachmentId: string | null
  parts: GmailPart[]
}

const MAX_DEPTH = 12
const MAX_PARTS = 500

const str = (value: unknown) => (typeof value === 'string' ? value : '')

/** A payload's headers by lower-case name, the first of each name kept, raw as Gmail gives them. */
function headersOf(value: unknown): Map<string, string> {
  const found = new Map<string, string>()
  for (const header of Array.isArray(value) ? (value as unknown[]) : []) {
    if (isRecord(header) && typeof header.name === 'string' && typeof header.value === 'string') {
      const name = header.name.toLowerCase()
      if (!found.has(name)) {
        found.set(name, header.value)
      }
    }
  }
  return found
}

/** The payload's tree of parts, cut at MAX_DEPTH levels and MAX_PARTS parts in all. */
export function partsOf(payload: unknown): GmailPart | null {
  let count = 0
  const read = (value: unknown, depth: number): GmailPart | null => {
    if (!isRecord(value) || depth > MAX_DEPTH || count >= MAX_PARTS) {
      return null
    }
    count += 1
    return partOf(value, (child) => read(child, depth + 1))
  }
  return read(payload, 0)
}

function partOf(payload: Json, child: (value: unknown) => GmailPart | null): GmailPart {
  const body: Json = isRecord(payload.body) ? payload.body : {}
  const children = Array.isArray(payload.parts) ? (payload.parts as unknown[]) : []
  return {
    mimeType: str(payload.mimeType).toLowerCase(),
    headers: headersOf(payload.headers),
    filename: str(payload.filename),
    size: typeof body.size === 'number' && Number.isSafeInteger(body.size) && body.size >= 0 ? body.size : null,
    data: typeof body.data === 'string' ? body.data : null,
    attachmentId: typeof body.attachmentId === 'string' ? body.attachmentId : null,
    parts: children.flatMap((one) => child(one) ?? []),
  }
}

/** A Content-Type parameter's value, such as the charset; null when the header names none. */
export function param(part: GmailPart, name: string): string | null {
  const type = part.headers.get('content-type') ?? ''
  const match = new RegExp(`;\\s*${name}\\s*=\\s*(?:"([^"]*)"|([^;\\s]*))`, 'i').exec(type)
  const value = match?.[1] ?? match?.[2] ?? ''
  return value === '' ? null : value
}

export const isAttachment = (part: GmailPart) =>
  part.filename !== '' || /^\s*attachment/i.test(part.headers.get('content-disposition') ?? '')

/** The content id of a part without its angle brackets; null when it has none. */
export function contentId(part: GmailPart): string | null {
  const raw = (part.headers.get('content-id') ?? part.headers.get('x-attachment-id') ?? '').trim()
  const bare = raw.replace(/^<|>$/g, '').trim()
  return bare === '' ? null : bare
}

/** What the reply quotes: the first text and HTML bodies, and the images the HTML can show. */
export interface BodyParts {
  text: GmailPart | null
  html: GmailPart | null
  images: GmailPart[]
}

/** Walks the tree for the body parts, never into an attached or forwarded message. */
export function bodyParts(root: GmailPart): BodyParts {
  const found: BodyParts = { text: null, html: null, images: [] }
  const visit = (part: GmailPart) => {
    if (part.mimeType === 'message/rfc822') {
      return
    }
    if (part.mimeType.startsWith('multipart/')) {
      part.parts.forEach(visit)
      return
    }
    if (part.mimeType.startsWith('image/') && contentId(part) !== null) {
      found.images.push(part)
    } else if (part.mimeType === 'text/plain' && !isAttachment(part)) {
      found.text ??= part
    } else if (part.mimeType === 'text/html' && !isAttachment(part)) {
      found.html ??= part
    }
  }
  visit(root)
  return found
}
