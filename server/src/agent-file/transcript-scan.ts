import { AGENT_FILE_LIMITS, formatBytes } from '@seti/shared'
import { HttpError } from '../http.js'
import { exportChain } from '../runtimes/claude/transcript-chain.js'
import { exportedLine, type TranscriptEntry } from '../runtimes/claude/transcript-entries.js'
import { scrubValue } from '../scrub.js'
import { transcriptLines, type OpenTranscript, type ReadPlan } from './transcript-reader.js'

/** What an export may keep and scan; tests lower them to build modest files. */
export interface ExportLimits {
  /** Bytes of kept lines, under what an import unpacks. */
  keptBytes: number
  /** Kept lines, under what an import reads with its manifest. */
  keptLines: number
  /** Lines of any kind in the exported part, which bounds the chain's memory. */
  partLines: number
  lineBytes: number
  packedBytes: number
  readMax: number
  readMs: number
}

export const EXPORT_LIMITS: ExportLimits = {
  keptBytes: AGENT_FILE_LIMITS.unpackedBytes - 64 * 1024,
  keptLines: AGENT_FILE_LIMITS.lines - 1,
  partLines: 2_000_000,
  lineBytes: AGENT_FILE_LIMITS.lineBytes,
  packedBytes: AGENT_FILE_LIMITS.packedBytes,
  readMax: 4 * 1024 * 1024 * 1024,
  readMs: 5 * 60 * 1000,
}

/** A stretch of the transcript an export could start at: the whole, or from a compaction. */
class Part {
  /** The 0-based line it starts at. */
  readonly start: number
  /** The compaction's time; null for the whole conversation. */
  readonly since: string | null
  keptBytes = 0
  keptLines = 0
  lines = 0
  /** The first line in it the file cannot carry, and why. */
  problem: { line: number; why: string } | null = null

  constructor(start: number, since: string | null) {
    this.start = start
    this.since = since
  }

  /** Counts one line in: its kept size, and the first problem. */
  count(why: string | null | undefined, entry: TranscriptEntry | null, line: number): void {
    const size = entry === null ? 0 : Buffer.byteLength(JSON.stringify(entry)) + 1
    this.lines += 1
    this.keptBytes += size
    this.keptLines += size === 0 ? 0 : 1
    if (typeof why === 'string' && this.problem === null) {
      this.problem = { line, why }
    }
  }
}

const parsed = (line: string): unknown => {
  try {
    return JSON.parse(line)
  } catch {
    return null
  }
}

const newPart = (start: number, since: string | null): Part => new Part(start, since)

const isBoundary = (entry: TranscriptEntry) => entry.type === 'system' && entry.subtype === 'compact_boundary'

/** Adds one line to the parts it belongs to: the whole, and the part since the last compaction. */
function tally(parts: Part[], line: string | null, at: number, limits: ExportLimits): void {
  const result = line === null ? null : exportedLine(parsed(line))
  const entry = result?.entry ?? null
  if (entry !== null && isBoundary(entry)) {
    parts.splice(1, 1, newPart(at, typeof entry.timestamp === 'string' ? entry.timestamp : null))
  }
  const why = line === null ? `is over ${formatBytes(limits.lineBytes)}` : (result?.broken ?? null)
  for (const part of parts) {
    part.count(why, entry, at + 1)
  }
}

const fits = (part: Part, limits: ExportLimits) =>
  part.problem === null &&
  part.keptBytes <= limits.keptBytes &&
  part.keptLines <= limits.keptLines &&
  part.lines <= limits.partLines

/** Why no part can be exported, in words that say what helps. */
function refusal(whole: Part, last: Part | undefined, limits: ExportLimits): HttpError {
  const part = last ?? whole
  if (part.problem !== null) {
    return new HttpError(
      409,
      `Line ${String(part.problem.line)} of this agent's transcript is a message Seti cannot carry: it ` +
        `${part.problem.why}. Nothing was exported.`,
    )
  }
  const size = `over ${formatBytes(limits.keptBytes)} of messages or ${String(limits.keptLines)} lines`
  return new HttpError(
    413,
    last === undefined
      ? `This agent's conversation is too long to export (${size}) and has no compaction to start from. ` +
          'Compact it, then export again: the file then holds the conversation since that compaction.'
      : `This agent's conversation since its last compaction is still too long to export (${size}). ` +
          'Compact it again, then export: the file holds the conversation since the newest compaction.',
  )
}

/** The parts an export can choose from, best first: the whole conversation, then since compaction. */
export async function exportableParts(opened: OpenTranscript, plan: ReadPlan, limits: ExportLimits): Promise<Part[]> {
  const parts: Part[] = [newPart(0, null)]
  let at = 0
  for await (const line of transcriptLines(opened, plan)) {
    tally(parts, line, at, limits)
    at += 1
  }
  const [whole = newPart(0, null), last] = parts
  const usable = [whole, ...(last === undefined ? [] : [last])].filter((part) => fits(part, limits))
  if (usable.length === 0) {
    throw refusal(whole, last, limits)
  }
  return usable
}

/**
 * The kept lines from the part's first line on, credentials redacted, the chain built afresh. The
 * agent can rewrite its file between the two scans, so every check runs again here.
 */
export async function partEntries(
  opened: OpenTranscript,
  plan: ReadPlan,
  part: Part,
  limits: ExportLimits,
): Promise<TranscriptEntry[]> {
  const kept: TranscriptEntry[] = []
  const chain = exportChain()
  const seen = newPart(part.start, part.since)
  let at = 0
  for await (const line of transcriptLines(opened, plan)) {
    at += 1
    if (at <= part.start) {
      continue
    }
    const { entry, broken } = line === null ? { entry: null, broken: null } : chain.add(parsed(line))
    seen.count(line === null ? `is over ${formatBytes(limits.lineBytes)}` : broken, entry, at)
    if (!fits(seen, limits)) {
      throw refusal(seen, part.since === null ? undefined : seen, limits)
    }
    if (entry !== null) {
      kept.push(scrubValue(entry))
    }
  }
  return kept
}

export type { Part as ExportPart }
