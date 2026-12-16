import type { RefObject } from 'react'

export const lineId = (line: number) => `note-line-${String(line)}`

/** Scrolls a line of the notes dialog's list into view. */
export function showLine(list: RefObject<HTMLElement | null>, line: number) {
  list.current?.querySelector(`#${lineId(line)}`)?.scrollIntoView({ block: 'nearest' })
}

export const NOTE_FIELD = 'line-note'

/** Moves to the note field once lines are picked, so the note can be typed at once. */
export function focusNote() {
  document.getElementById(NOTE_FIELD)?.focus()
}
