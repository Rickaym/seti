import { CONTROL_CHARS, HIDDEN_CHARS, withoutHidden } from '@seti/shared'

const MARKDOWN_LINK = /\[([^\]\n]{0,500})\]\(([^)\s]{1,2000})\)/g
const SLACK_LINK = /<((?:https?|mailto):[^|>\s]+)(?:\|([^>\n]*))?>/g

/** The most text a plain message keeps; the call as written holds all of it. */
const MESSAGE_CHARS = 5000

const codePoint = (char: string) => `<U+${(char.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')}>`

/** A carriage return that does not end a line, which a terminal uses to write over text. */
const LONE_CR = /\r(?!\n)/g
/** Tag characters, which can carry text no one sees. */
const SMUGGLED = /[\u{E0000}-\u{E007F}]/gu

/** Text with hidden and control characters, tab and line ends aside, as <U+XXXX>; and their count. */
export function markHidden(text: string): { text: string; hidden: number } {
  let hidden = 0
  const mark = (char: string) => {
    hidden += 1
    return codePoint(char)
  }
  const shown = text
    .replace(HIDDEN_CHARS, mark)
    .replace(SMUGGLED, mark)
    .replace(CONTROL_CHARS, mark)
    .replace(LONE_CR, mark)
  return { text: shown, hidden }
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
  const { text: shown, hid } = withoutHidden(realLinks(text))
  const trimmed = shown.trim()
  const cut = trimmed.length > MESSAGE_CHARS
  return { text: cut ? `${trimmed.slice(0, MESSAGE_CHARS - 3)}...` : trimmed, hid, cut }
}
