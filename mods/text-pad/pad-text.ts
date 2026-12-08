/** The most characters one pad holds, the single pad's limit, so a pad loads and saves quickly. */
export const PAD_MAX = 20_000

/** The most pads there are; past this a strip of tabs stops being something to scan. */
export const PADS_MAX = 20

/** The most characters of a pad's name, which is a tab's label rather than a note. */
export const NAME_MAX = 40

/** Whether a pad's text is past what one pad holds. */
export const padTooLong = (text: string) => text.length > PAD_MAX

/** The pad with one more line at its end. */
export function withLine(text: string, line: string): string {
  if (text === '') {
    return line
  }
  return text.endsWith('\n') ? `${text}${line}` : `${text}\n${line}`
}
