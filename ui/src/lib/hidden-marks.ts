import { CONTROL_CHARS, HIDDEN_CHARS, TAG_CHARS } from '@seti/shared'

const ZERO_WIDTH_JOINER = /\u200D/g

const marker = (char: string) => `<U+${(char.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')}>`

/**
 * Text with every hidden, direction, tag and control character drawn as a visible `<U+202E>`
 * marker, and whether it had any, so a call cannot read as something other than what it runs.
 */
export function markedHidden(text: string): { text: string; hid: boolean } {
  const shown = text
    .replace(HIDDEN_CHARS, marker)
    .replace(TAG_CHARS, marker)
    .replace(ZERO_WIDTH_JOINER, marker)
    .replace(CONTROL_CHARS, marker)
  return { text: shown, hid: shown !== text }
}
