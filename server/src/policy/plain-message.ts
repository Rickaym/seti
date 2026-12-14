import { clip, oneLine } from '@seti/shared'
/** Characters that hide text or turn its direction: zero-width marks and bidirectional controls. */
const HIDDEN =
  /[\u200B\u200C\u200E\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\u061C\uFEFF\u00AD\u180E\u115F\u1160\u3164\uFFA0]|\u034F/g
/** Control characters other than tab and line breaks, and line separators a phone may not show. */
const CONTROL = /(?![\t\n\r])\p{Cc}|[\u2028\u2029]/gu

const MARKDOWN_LINK = /\[([^\]\n]{0,500})\]\(([^)\s]{1,2000})\)/g
const SLACK_LINK = /<((?:https?|mailto):[^|>\s]+)(?:\|([^>\n]*))?>/g

/** The most text a plain message keeps; the call as written holds all of it. */
const MESSAGE_CHARS = 5000

/** Tag characters, which can carry text no one sees. */
const SMUGGLED = /[\u{E0000}-\u{E007F}]/gu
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

/** Text with hidden characters removed, and whether it had any; an emoji keeps its joiners. */
export function visible(text: string): { text: string; hid: boolean } {
  const shown = text
    .replace(HIDDEN, '')
    .replace(SMUGGLED, '')
    .replace(JOINERS, (joiner: string, at: number, whole: string) => (shapesEmoji(whole, at, joiner) ? joiner : ''))
    .replace(CONTROL, ' ')
  return { text: shown, hid: shown !== text.replace(CONTROL, ' ') }
}

const codePoint = (char: string) => `<U+${(char.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')}>`

/** A carriage return that does not end a line, which a terminal uses to write over text. */
const LONE_CR = /\r(?!\n)/g

/** Text with hidden and control characters, tab and line ends aside, as <U+XXXX>; and their count. */
export function markHidden(text: string): { text: string; hidden: number } {
  let hidden = 0
  const mark = (char: string) => {
    hidden += 1
    return codePoint(char)
  }
  const shown = text.replace(HIDDEN, mark).replace(SMUGGLED, mark).replace(CONTROL, mark).replace(LONE_CR, mark)
  return { text: shown, hidden }
}

/** A name or label on one line: no hidden characters, no line breaks, at most `max` characters. */
export function oneLineName(text: string, max = 80): string {
  const line = oneLine(visible(text).text)
  return clip(line, max)
}

/** A link as its readers can check it: its label, then its real address unless the label is it. */
function linkText(label: string | undefined, url: string): string {
  const shown = (label ?? '').trim()
  return shown === '' || shown === url ? url : `${shown} (${url})`
}

/** Links written in Slack's or Markdown's form, each followed by the address it really opens. */
const realLinks = (text: string): string =>
  text
    .replace(SLACK_LINK, (_whole, url: string, label: string | undefined) => linkText(label, url))
    .replace(MARKDOWN_LINK, (_whole, label: string, url: string) => linkText(label, url))

/** A message as a request shows it: real link addresses, nothing hidden, cut to a sane length. */
export function shownMessage(text: string): { text: string; hid: boolean; cut: boolean } {
  const { text: shown, hid } = visible(realLinks(text))
  const trimmed = shown.trim()
  const cut = trimmed.length > MESSAGE_CHARS
  return { text: cut ? clip(trimmed, MESSAGE_CHARS) : trimmed, hid, cut }
}
