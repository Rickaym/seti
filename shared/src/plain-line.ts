import { clip } from './clip.js'
import { oneLine } from './one-line.js'

/** Characters that hide text or turn its direction: zero-width marks and bidirectional controls. */
export const HIDDEN_CHARS =
  /[\u200B\u200C\u200E\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\u061C\uFEFF\u00AD\u180E\u115F\u1160\u3164\uFFA0]|\u034F/g
/** Control characters other than tab and line breaks, and line separators a phone may not show. */
export const CONTROL_CHARS = /(?![\t\n\r])\p{Cc}|[\u2028\u2029]/gu

/** Text with hidden characters removed, and whether it had any. */
export function withoutHidden(text: string): { text: string; hid: boolean } {
  const shown = text.replace(HIDDEN_CHARS, '').replace(CONTROL_CHARS, ' ')
  return { text: shown, hid: shown !== text.replace(CONTROL_CHARS, ' ') }
}

/**
 * Text someone else wrote, such as a name or a meeting title, as one plain line: no control,
 * hidden or direction characters, no line breaks, and at most `max` characters.
 */
export function plainLine(text: string, max = 80): string {
  return clip(oneLine(withoutHidden(text).text), max)
}
