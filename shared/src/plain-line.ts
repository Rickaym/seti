import { clip } from './clip.js'
import { oneLine } from './one-line.js'

/** Characters that hide text or turn its direction: zero-width marks and bidirectional controls. */
export const HIDDEN_CHARS =
  /[\u200B\u200C\u200E\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\u061C\uFEFF\u00AD\u180E\u115F\u1160\u3164\uFFA0]|\u034F/g
/** Control characters other than tab and line breaks, and line separators a phone may not show. */
export const CONTROL_CHARS = /(?![\t\n\r])\p{Cc}|[\u2028\u2029]/gu
/** Tag characters, which can carry text no one sees. */
export const TAG_CHARS = /[\u{E0000}-\u{E007F}]/gu
/** The zero-width joiner and variation selectors, which hide text unless they shape an emoji. */
const JOINERS = /\u200D|[\uFE00-\uFE0F]|[\u{E0100}-\u{E01EF}]/gu
const PICTURE = /^\p{Extended_Pictographic}$/u
/** What an emoji's joiner may follow: a picture, its emoji selector or a skin tone. */
const EMOJI_END = /^(?:\p{Extended_Pictographic}|\uFE0F|[\u{1F3FB}-\u{1F3FF}])$/u

const pointAt = (text: string, at: number) => String.fromCodePoint(text.codePointAt(at) ?? 0)

function pointBefore(text: string, at: number): string {
  const start = at >= 2 && /[\uDC00-\uDFFF]/.test(text.charAt(at - 1)) ? at - 2 : at - 1
  return start < 0 ? '' : pointAt(text, start)
}

/**
 * Whether a joiner shapes an emoji: a ZWJ between two, the emoji selector after a picture or a
 * keycap's digit; any other joiner or selector only hides.
 */
function shapesEmoji(text: string, at: number, joiner: string): boolean {
  const before = pointBefore(text, at)
  if (joiner === '\u200D') {
    return EMOJI_END.test(before) && PICTURE.test(pointAt(text, at + joiner.length))
  }
  return joiner === '\uFE0F' && (PICTURE.test(before) || /^[#*0-9]$/.test(before))
}

/**
 * Text with hidden characters removed, and whether it had any: zero-width, direction and tag
 * characters, and joiners and variation selectors that shape no emoji.
 */
export function withoutHidden(text: string): { text: string; hid: boolean } {
  const shown = text
    .replace(HIDDEN_CHARS, '')
    .replace(TAG_CHARS, '')
    .replace(JOINERS, (joiner: string, at: number, whole: string) => (shapesEmoji(whole, at, joiner) ? joiner : ''))
    .replace(CONTROL_CHARS, ' ')
  return { text: shown, hid: shown !== text.replace(CONTROL_CHARS, ' ') }
}

/**
 * Text someone else wrote, such as a name or a meeting title, as one plain line: no control,
 * hidden or direction characters, no line breaks, and at most `max` characters.
 */
export function plainLine(text: string, max = 80): string {
  return clip(oneLine(withoutHidden(text).text), max)
}
