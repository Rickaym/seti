import { TextDecoder } from 'node:util'
import { oneLine } from '@seti/shared'

const ENCODED_WORD = /=\?([^?\s]{1,40})\?([bq])\?([^?\s]*)\?=/gi
const BETWEEN_WORDS = /(=\?[^?\s]{1,40}\?[bq]\?[^?\s]*\?=)\s+(?==\?)/gi

function decoderFor(charset: string): TextDecoder {
  try {
    return new TextDecoder(charset.trim().toLowerCase())
  } catch {
    return new TextDecoder('utf-8')
  }
}

const isUtf8 = (charset: string) => /^(utf-?8|us-ascii|ascii)$/i.test(charset.trim())

/**
 * Bytes as text in their declared charset. Bytes that already read as valid UTF-8 are taken as
 * UTF-8 whatever the label says, since a mislabelled UTF-8 body is far more common than a
 * single-byte text that happens to be valid UTF-8; an unknown label reads as UTF-8.
 */
export function decodeText(bytes: Uint8Array, charset: string | null): string {
  const label = charset ?? 'utf-8'
  if (!isUtf8(label) && bytes.some((byte) => byte > 0x7f)) {
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    } catch {
      return decoderFor(label).decode(bytes)
    }
  }
  return decoderFor(label).decode(bytes)
}

function qBytes(text: string): Buffer {
  const spaced = text.replace(/_/g, ' ')
  const out: number[] = []
  for (let i = 0; i < spaced.length; i++) {
    const hex = spaced[i] === '=' ? spaced.slice(i + 1, i + 3) : ''
    if (/^[0-9a-f]{2}$/i.test(hex)) {
      out.push(Number.parseInt(hex, 16))
      i += 2
    } else {
      out.push(spaced.charCodeAt(i) & 0xff)
    }
  }
  return Buffer.from(out)
}

/** A header value with any RFC 2047 encoded words decoded; plain values come back as they are. */
export function decodeWords(value: string): string {
  if (!value.includes('=?')) {
    return value
  }
  return value
    .replace(BETWEEN_WORDS, '$1')
    .replace(ENCODED_WORD, (_word, charset: string, kind: string, data: string) => {
      const bytes = kind.toLowerCase() === 'b' ? Buffer.from(data, 'base64') : qBytes(data)
      return decodeText(bytes, charset.split('*')[0] ?? 'utf-8')
    })
}

/** A header value safe to place in one header line: no CR, LF or other control characters. */
export const headerSafe = (value: string) => oneLine(value).replace(/\p{Cc}/gu, '')
