/** A remount this soon after the line left is the same line moving, such as a row changing group. */
const REMOUNT_MS = 300

/** What a line just did: nothing to show, or a change from `was` (null when it had no text). */
export type LineStep = { kind: 'still' } | { kind: 'changed'; was: string | null }

const STILL: LineStep = { kind: 'still' }

interface Seen {
  text: string | null
  /** When its last instance unmounted; null while one is mounted or it never left. */
  leftAt: number | null
}

/**
 * The text each tracked line last showed, kept across remounts, so a line animates only when its
 * text really changes: never on first sight, on the same text, or on coming back into view.
 */
export function createLineMemory() {
  const seen = new Map<string, Seen>()
  return {
    /** A line mounts; it animates only when it moved moments ago and its text changed meanwhile. */
    mounted(track: string, text: string | null, now: number): LineStep {
      const last = seen.get(track)
      seen.set(track, { text, leftAt: null })
      if (last === undefined || last.text === text || last.leftAt === null) {
        return STILL
      }
      return now - last.leftAt <= REMOUNT_MS ? { kind: 'changed', was: last.text } : STILL
    },
    /** A mounted line's text changed from `was` to `text`. */
    changed(track: string, was: string | null, text: string | null): LineStep {
      seen.set(track, { text, leftAt: null })
      return was === text ? STILL : { kind: 'changed', was }
    },
    /** A line unmounts, keeping its text for the next mount to compare. */
    left(track: string, now: number): void {
      const last = seen.get(track)
      if (last !== undefined) {
        seen.set(track, { text: last.text, leftAt: now })
      }
    },
  }
}

/** Every tracked line on the page, for the page load's lifetime. */
export const lineMemory = createLineMemory()
