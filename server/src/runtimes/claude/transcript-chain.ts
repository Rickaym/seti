import { keptEntry, parentOf, uuidOf, type TranscriptEntry } from './transcript-entries.js'

/**
 * Builds an agent file's lines from a transcript in one pass, in the order it was written. A line
 * that stays behind hands its children the nearest kept line above it, resolved once when it is
 * read, so the work stays linear. A link to a line not read yet resolves to none, which also
 * breaks any cycle, and a uuid seen before drops the later line.
 */
export function exportChain() {
  const kept = new Set<string>()
  const dropped = new Map<string, string | null>()
  const above = (link: unknown): string | null => {
    if (typeof link !== 'string') {
      return null
    }
    return kept.has(link) ? link : (dropped.get(link) ?? null)
  }
  return {
    /** The line as the file keeps it, links resolved; null when it stays behind. */
    add(value: unknown): TranscriptEntry | null {
      const uuid = uuidOf(value)
      if (uuid !== null && (kept.has(uuid) || dropped.has(uuid))) {
        return null
      }
      const entry = keptEntry(value)
      if (entry === null) {
        if (uuid !== null) {
          dropped.set(uuid, above(parentOf(value)))
        }
        return null
      }
      if (entry.type === 'summary') {
        const leaf = entry.leafUuid
        return typeof leaf === 'string' && dropped.has(leaf)
          ? { ...entry, leafUuid: dropped.get(leaf) ?? undefined }
          : entry
      }
      kept.add(String(entry.uuid))
      const logical = entry.logicalParentUuid === undefined ? {} : { logicalParentUuid: above(entry.logicalParentUuid) }
      return { ...entry, parentUuid: above(entry.parentUuid), ...logical }
    },
  }
}

/**
 * Checks the chain of an agent file from elsewhere as an export writes it: every uuid once, and
 * every parent a line written before it, so no cycle or dangling link reaches Claude Code.
 */
export function importChain() {
  const seen = new Set<string>()
  const earlier = (link: unknown) => link === undefined || link === null || (typeof link === 'string' && seen.has(link))
  return {
    /** Why the line breaks the chain, as the end of a sentence; null when it fits. */
    refusal(entry: TranscriptEntry): string | null {
      if (entry.type === 'summary') {
        return null
      }
      const uuid = String(entry.uuid)
      if (seen.has(uuid)) {
        return 'repeats a uuid'
      }
      if (!earlier(entry.parentUuid) || !earlier(entry.logicalParentUuid)) {
        return 'names a parent that is not an earlier line'
      }
      seen.add(uuid)
      return null
    },
  }
}
