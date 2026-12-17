import { isDeepStrictEqual } from 'node:util'
import { isRecord } from '@seti/shared'
import { z } from 'zod'
import { shownLine } from './transcript-shown.js'

const DAY_MS = 24 * 60 * 60 * 1000
const EARLIEST = Date.UTC(2020, 0, 1)

/** A time Claude Code wrote, from its first release to a day past now, so ordering stays sane. */
const timestamp = z.iso
  .datetime({ offset: true })
  .refine((at) => Date.parse(at) >= EARLIEST && Date.parse(at) <= Date.now() + DAY_MS, 'not a plausible time')

const lineId = z.string().min(1).max(100)
const block = z.looseObject({ type: z.string().max(60) })
const content = z.union([z.string(), z.array(block)])
const message = z.looseObject({ role: z.enum(['user', 'assistant']), content })

const chain = {
  uuid: lineId,
  parentUuid: lineId.nullable(),
  logicalParentUuid: lineId.nullable().optional(),
  isSidechain: z.boolean().optional(),
  timestamp,
  userType: z.string().max(40).optional(),
  version: z.string().max(40).optional(),
  isMeta: z.boolean().optional(),
}

/** A prompt typed while a turn ran, which Claude Code folds in as an attachment. */
const queuedCommand = z.strictObject({
  type: z.literal('queued_command'),
  prompt: content,
  source_uuid: lineId.optional(),
  commandMode: z.literal('prompt').optional(),
})

/**
 * Every line an agent file carries, each with only the keys resume reads: the conversation, the
 * prompts queued during a turn, compaction boundaries and summaries. Progress lines, hook and
 * memory attachments, file backups, titles, tags, modes, settings, tool-result copies and every
 * key naming this machine stay behind on export and refuse the file on import.
 */
const LINES = {
  user: z.strictObject({
    type: z.literal('user'),
    ...chain,
    message,
    isCompactSummary: z.boolean().optional(),
    isVisibleInTranscriptOnly: z.boolean().optional(),
  }),
  assistant: z.strictObject({
    type: z.literal('assistant'),
    ...chain,
    message,
    requestId: z.string().max(200).optional(),
    isApiErrorMessage: z.boolean().optional(),
  }),
  system: z.strictObject({
    type: z.literal('system'),
    ...chain,
    subtype: z.literal('compact_boundary'),
    content: z.string().max(10_000).optional(),
    level: z.string().max(20).optional(),
    compactMetadata: z
      .strictObject({ trigger: z.string().max(40), preTokens: z.number() })
      .partial()
      .optional(),
  }),
  attachment: z.strictObject({ type: z.literal('attachment'), ...chain, attachment: queuedCommand }),
  summary: z.strictObject({ type: z.literal('summary'), summary: z.string().max(10_000), leafUuid: lineId.optional() }),
} as const

type LineType = keyof typeof LINES
const isLineType = (type: unknown): type is LineType => typeof type === 'string' && Object.hasOwn(LINES, type)

export type TranscriptEntry = Record<string, unknown> & { type: LineType }

/** The keys of `value` that `keys` names, so a nested record keeps nothing else. */
function picked(value: unknown, keys: readonly string[]): unknown {
  return isRecord(value)
    ? Object.fromEntries(keys.filter((key) => Object.hasOwn(value, key)).map((k) => [k, value[k]]))
    : value
}

/** The line cut to the keys its type allows, nested records included. */
function projected(line: Record<string, unknown>, type: LineType): Record<string, unknown> {
  const out = picked(line, Object.keys(LINES[type].shape)) as Record<string, unknown>
  if (type === 'attachment') {
    out.attachment = picked(line.attachment, Object.keys(queuedCommand.shape))
  }
  if (type === 'system' && line.compactMetadata !== undefined) {
    out.compactMetadata = picked(line.compactMetadata, ['trigger', 'preTokens'])
  }
  return out
}

/** A transcript line as an export reads it: kept, left behind, or a message Seti cannot carry. */
export type Exported = { entry: TranscriptEntry; broken: null } | { entry: null; broken: string | null }

const LEFT: Exported = { entry: null, broken: null }

/**
 * The line as an agent file keeps it: cut to its allowed keys and to what the chat shows. A
 * user or assistant line failing its checks is `broken`: export reports it, never drops it.
 */
export function exportedLine(value: unknown): Exported {
  if (!isRecord(value) || !isLineType(value.type)) {
    return LEFT
  }
  const line = LINES[value.type].safeParse(projected(value, value.type))
  if (!line.success) {
    const conversation = value.type === 'user' || value.type === 'assistant'
    return conversation ? { entry: null, broken: issueText(line.error) } : LEFT
  }
  const shown = shownLine(line.data)
  return shown === null ? LEFT : { entry: shown, broken: null }
}

/** What is wrong with a line, naming only a key of the schema, never one from the file. */
function issueText(error: z.ZodError): string {
  const issue = error.issues[0]
  const key = issue?.path[0]
  if (issue?.code === 'unrecognized_keys' || typeof key !== 'string') {
    return 'sets a key agent files do not carry'
  }
  return `has a ${key} that is not valid`
}

/** A checked line of an agent file, or why it was refused, as the end of a sentence. */
type Checked = { entry: TranscriptEntry; refusal: null } | { entry: null; refusal: string }

const refusedLine = (refusal: string): Checked => ({ entry: null, refusal })

/** A line of an agent file from elsewhere, taken only exactly as an export writes one. */
export function strictEntry(value: unknown): Checked {
  if (!isRecord(value)) {
    return refusedLine('is not a transcript line')
  }
  if (!isLineType(value.type)) {
    return refusedLine('holds a kind of record agent files do not carry')
  }
  const line = LINES[value.type].safeParse(value)
  if (!line.success) {
    return refusedLine(issueText(line.error))
  }
  if (!isDeepStrictEqual(shownLine(line.data), line.data)) {
    return refusedLine('carries text the chat would not show')
  }
  return { entry: line.data, refusal: null }
}

/** The uuid a line names, valid or not, so a duplicate or a dropped line's children are known. */
export const uuidOf = (value: unknown): string | null =>
  isRecord(value) && typeof value.uuid === 'string' && value.uuid.length <= 100 ? value.uuid : null

/** The parent a line names, or null. */
export const parentOf = (value: unknown): string | null =>
  isRecord(value) && typeof value.parentUuid === 'string' ? value.parentUuid : null

/** The line written into this machine's transcript of session `sessionId` in folder `cwd`. */
export const placedEntry = (entry: TranscriptEntry, sessionId: string, cwd: string): Record<string, unknown> =>
  entry.type === 'summary' ? entry : { ...entry, cwd, sessionId }
