import { z } from 'zod'

/**
 * Lines of a Claude Code transcript an agent file carries: the conversation, its compaction
 * summaries and the records that say which tool results the model saw shortened. Everything else
 * describes this machine (file backups, titles, tags, queued input, modes, relocations, settings)
 * and stays behind.
 */
const KEPT_TYPES = new Set(['user', 'assistant', 'system', 'summary', 'attachment', 'progress', 'content-replacement'])

/** Keys a moved line loses: where and how it ran here, and the session it belonged to. */
const DROPPED_KEYS = new Set(['cwd', 'sessionId', 'permissionMode', 'forkedFrom', 'requestSessionId'])

/** Keys that point at another line, which a dropped line's parent takes over. */
const LINK_KEYS = ['parentUuid', 'logicalParentUuid', 'leafUuid'] as const

const lineShape = z.looseObject({
  type: z.string().regex(/^[a-z][a-z_-]{0,40}$/),
  uuid: z.string().max(100).optional(),
  parentUuid: z.string().max(100).nullable().optional(),
})

export type TranscriptEntry = Record<string, unknown>

/** The line as an agent file keeps it, or null for a line that stays behind or is not one. */
export function keptEntry(value: unknown): TranscriptEntry | null {
  const line = lineShape.safeParse(value)
  if (!line.success || !KEPT_TYPES.has(line.data.type)) {
    return null
  }
  return Object.fromEntries(Object.entries(line.data).filter(([key]) => !DROPPED_KEYS.has(key)))
}

/** A checked line of an agent file, or why it was refused, as the end of a sentence. */
type Checked = { entry: TranscriptEntry; refusal: null } | { entry: null; refusal: string }

const refusedLine = (refusal: string): Checked => ({ entry: null, refusal })

/**
 * A line of an agent file from elsewhere, taken only as an export writes it. A key an export
 * drops, such as a permission mode, refuses the line.
 */
export function strictEntry(value: unknown): Checked {
  const line = lineShape.safeParse(value)
  if (!line.success) {
    return refusedLine('is not a transcript line')
  }
  if (!KEPT_TYPES.has(line.data.type)) {
    return refusedLine('holds a kind of record agent files do not carry')
  }
  const extra = Object.keys(line.data).find((key) => DROPPED_KEYS.has(key))
  return extra === undefined
    ? { entry: line.data, refusal: null }
    : refusedLine(`sets ${extra}, which agent files do not carry`)
}

/** The uuid and parent of a line that stays behind, so its children can skip over it. */
export function droppedLink(value: unknown): [string, string | null] | null {
  const line = lineShape.safeParse(value)
  return line.success && typeof line.data.uuid === 'string' ? [line.data.uuid, line.data.parentUuid ?? null] : null
}

/** Points every link at a dropped line to the nearest kept line above it, so the chain holds. */
export function relink(entries: readonly TranscriptEntry[], dropped: ReadonlyMap<string, string | null>) {
  const above = (uuid: string): string | null => {
    let at: string | null = uuid
    for (let hops = 0; at !== null && dropped.has(at) && hops <= dropped.size; hops++) {
      at = dropped.get(at) ?? null
    }
    return at
  }
  return entries.map((entry) => {
    const moved = LINK_KEYS.filter((key) => typeof entry[key] === 'string' && dropped.has(entry[key]))
    return moved.length === 0
      ? entry
      : { ...entry, ...Object.fromEntries(moved.map((key) => [key, above(String(entry[key]))])) }
  })
}

/** The line written into this machine's transcript of session `sessionId` in folder `cwd`. */
export const placedEntry = (entry: TranscriptEntry, sessionId: string, cwd: string): TranscriptEntry =>
  entry.type === 'summary' ? entry : { ...entry, cwd, sessionId }
