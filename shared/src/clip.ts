/** The most characters a cut moves to keep a combining sequence or a joined emoji whole. */
const JOIN_STEPS = 16

const isHigh = (code: number) => code >= 0xd800 && code <= 0xdbff
const isLow = (code: number) => code >= 0xdc00 && code <= 0xdfff
const ZWJ = 0x200d
const MARK = /^\p{M}/u

/** Whether a cut at `at` splits a character, a mark from its letter, or an emoji's joiner. */
function splits(text: string, at: number): boolean {
  const before = text.charCodeAt(at - 1)
  const after = text.charCodeAt(at)
  const next = text.codePointAt(at)
  const mark = next !== undefined && MARK.test(String.fromCodePoint(next))
  return isHigh(before) || isLow(after) || before === ZWJ || after === ZWJ || mark
}

/** The nearest place at or before `at` where a cut splits no character; a pair stays whole. */
export function cutBefore(text: string, at: number): number {
  let cut = Math.max(0, Math.min(at, text.length))
  for (let step = 0; step < JOIN_STEPS && cut > 0 && splits(text, cut); step++) {
    cut--
  }
  return cut > 0 && isHigh(text.charCodeAt(cut - 1)) ? cut - 1 : cut
}

/** The nearest place at or after `at` where a cut splits no character; a pair stays whole. */
export function cutAfter(text: string, at: number): number {
  let cut = Math.max(0, Math.min(at, text.length))
  for (let step = 0; step < JOIN_STEPS && cut < text.length && splits(text, cut); step++) {
    cut++
  }
  return cut < text.length && isLow(text.charCodeAt(cut)) ? cut + 1 : cut
}

/** The text cut to `max` characters, ending in `...` when it was longer; no character is split. */
export const clip = (text: string, max: number) =>
  text.length <= max ? text : `${text.slice(0, cutBefore(text, max - 3))}...`

/** Outside text in Seti's double quotes, its own made single so it cannot close them. */
export const inQuotes = (text: string) => `"${text.replace(/["\u201C\u201D\u201E\u201F\u2033\u2036\uFF02]/g, "'")}"`

const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g

/** The text with each lone surrogate as U+FFFD, as UTF-8 storage keeps it. */
export const wellFormed = (text: string) => text.replace(LONE_SURROGATE, '\uFFFD')
