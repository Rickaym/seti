import { isRecord } from '@seti/shared'
import { exportedLine, parentOf, uuidOf, type Exported, type TranscriptEntry } from './transcript-entries.js'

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
  const left: Exported = { entry: null, broken: null }
  return {
    /** The line as the file keeps it, links resolved; why not when it is a broken message. */
    add(value: unknown): Exported {
      const uuid = uuidOf(value)
      if (uuid !== null && (kept.has(uuid) || dropped.has(uuid))) {
        return left
      }
      const line = exportedLine(value)
      const { entry } = line
      if (entry === null) {
        if (uuid !== null) {
          dropped.set(uuid, above(parentOf(value)))
        }
        return line
      }
      const parents = {
        parentUuid: above(entry.parentUuid),
        ...(entry.logicalParentUuid === undefined ? {} : { logicalParentUuid: above(entry.logicalParentUuid) }),
      }
      kept.add(String(entry.uuid))
      return { entry: { ...entry, ...parents }, broken: null }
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

/** The message content of a line, whatever its shape. */
const contentOf = (entry: TranscriptEntry): unknown => (isRecord(entry.message) ? entry.message.content : null)

const blocksOf = (entry: TranscriptEntry): Record<string, unknown>[] => {
  const content = contentOf(entry)
  return Array.isArray(content) ? content.filter(isRecord) : []
}

const repliesInText = (entry: TranscriptEntry): boolean =>
  typeof contentOf(entry) === 'string' || blocksOf(entry).some((block) => block.type === 'text')

/**
 * How many of the lines to keep so the conversation ends at a finished turn: an assistant reply
 * in text, or a compaction summary, with every tool call before it answered, as Claude Code
 * stands right after a compaction. A file that ends inside a turn would leave the next message
 * continuing a tool loop the API cannot take up again on another machine.
 */
export function finishedTurns(entries: readonly TranscriptEntry[]): number {
  const open = new Set<unknown>()
  let end = 0
  entries.forEach((entry, index) => {
    if (entry.isSidechain === true) {
      return
    }
    const blocks = blocksOf(entry)
    if (entry.type === 'user') {
      blocks.filter((block) => block.type === 'tool_result').forEach((block) => open.delete(block.tool_use_id))
      if (entry.isCompactSummary === true && open.size === 0) {
        end = index + 1
      }
      return
    }
    if (entry.type !== 'assistant') {
      return
    }
    const calls = blocks.filter((block) => block.type === 'tool_use')
    calls.forEach((block) => open.add(block.id))
    if (calls.length === 0 && open.size === 0 && repliesInText(entry)) {
      end = index + 1
    }
  })
  return end
}

/** Whether a part that starts at a compaction carries that compaction's summary. */
export const hasSummary = (entries: readonly TranscriptEntry[]): boolean =>
  entries.some((entry) => entry.type === 'user' && entry.isCompactSummary === true)
