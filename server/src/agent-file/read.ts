import fs from 'node:fs'
import { Writable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { setImmediate } from 'node:timers/promises'
import zlib from 'node:zlib'
import {
  AGENT_FILE_FORMAT,
  AGENT_FILE_LIMITS,
  AGENT_FILE_VERSION,
  AGENT_FILE_VERSIONS,
  agentFileManifest,
  agentFileManifestV1,
  formatBytes,
  isRecord,
  type AgentFileManifest,
} from '@seti/shared'
import { HttpError } from '../http.js'
import { exportChain, finishedTurns, hasSummary, importChain } from '../runtimes/claude/transcript-chain.js'
import { strictEntry, type TranscriptEntry } from '../runtimes/claude/transcript-entries.js'

/** An agent file as read and checked: its manifest and the transcript lines it carries. */
export interface AgentFile {
  manifest: AgentFileManifest
  entries: TranscriptEntry[]
}

const refused = (detail: string) => new HttpError(400, detail)

/** Lines checked between turns of the event loop, so a large file never holds it for long. */
const YIELD_EVERY = 500

const NOT_AN_AGENT_FILE = 'This is not a Seti agent file; export the agent from its More menu and load that file'

/** The file unpacked, refused past the size an export never exceeds. */
async function unpack(file: string): Promise<string> {
  if (fs.statSync(file).size > AGENT_FILE_LIMITS.packedBytes) {
    throw new HttpError(413, `An agent file is at most ${formatBytes(AGENT_FILE_LIMITS.packedBytes)}`)
  }
  const chunks: Buffer[] = []
  let size = 0
  const collect = new Writable({
    write(chunk: Buffer, _encoding, done) {
      size += chunk.length
      if (size > AGENT_FILE_LIMITS.unpackedBytes) {
        done(new HttpError(413, `An agent file unpacks to at most ${formatBytes(AGENT_FILE_LIMITS.unpackedBytes)}`))
        return
      }
      chunks.push(chunk)
      done()
    },
  })
  try {
    await pipeline(fs.createReadStream(file), zlib.createGunzip(), collect)
  } catch (e) {
    throw e instanceof HttpError ? e : refused(NOT_AN_AGENT_FILE)
  }
  return Buffer.concat(chunks).toString('utf8')
}

function json(line: string, at: number): unknown {
  if (Buffer.byteLength(line) > AGENT_FILE_LIMITS.lineBytes) {
    throw new HttpError(413, `Line ${String(at)} of the agent file is over ${formatBytes(AGENT_FILE_LIMITS.lineBytes)}`)
  }
  try {
    return JSON.parse(line)
  } catch {
    throw refused(at === 1 ? NOT_AN_AGENT_FILE : `Line ${String(at)} of the agent file is not JSON`)
  }
}

/** The manifest, with the version named when it is one this Seti does not read. */
function manifestOf(value: unknown): AgentFileManifest {
  if (!isRecord(value) || value.format !== AGENT_FILE_FORMAT) {
    throw refused(NOT_AN_AGENT_FILE)
  }
  if (typeof value.version !== 'number' || !AGENT_FILE_VERSIONS.includes(value.version)) {
    const version = Number.isSafeInteger(value.version) ? `version ${String(value.version)}` : 'an unknown version'
    throw refused(
      `This agent file is ${version}; this Seti reads versions up to ${String(AGENT_FILE_VERSION)}. ` +
        'Update Seti on both machines and export the agent again',
    )
  }
  const manifest =
    value.version === 1
      ? agentFileManifestV1
          .transform((v1): AgentFileManifest => ({ ...v1, version: AGENT_FILE_VERSION, part: 'whole', since: null }))
          .safeParse(value)
      : agentFileManifest.safeParse(value)
  if (!manifest.success) {
    const where = manifest.error.issues[0]?.path.join('.') ?? ''
    throw refused(
      where === '' ? "The agent file's manifest is not valid" : `The agent file's manifest is not valid at ${where}`,
    )
  }
  return manifest.data
}

/**
 * Reads an agent file from another machine as untrusted input: unpacked under caps, the manifest
 * checked strictly, and every transcript line one an export writes, or the whole file is refused.
 */
export async function readAgentFile(file: string): Promise<AgentFile> {
  const lines = (await unpack(file)).split('\n')
  if (lines.at(-1) === '') {
    lines.pop()
  }
  if (lines.length > AGENT_FILE_LIMITS.lines) {
    throw new HttpError(413, `An agent file holds at most ${String(AGENT_FILE_LIMITS.lines)} lines`)
  }
  const [head = '', ...rest] = lines
  const value = json(head, 1)
  const manifest = manifestOf(value)
  const older = isRecord(value) && value.version === 1
  const read = older ? await cutLines(rest) : await strictLines(rest)
  const entries = read.slice(0, finishedTurns(read))
  if (!older && entries.length !== read.length) {
    throw refused('The agent file ends in the middle of a turn')
  }
  if (!entries.some((entry) => entry.type === 'user')) {
    throw refused('The agent file holds no conversation')
  }
  if (manifest.part === 'since_compaction' && !hasSummary(entries)) {
    throw refused('The agent file starts at a compaction but holds no summary of it')
  }
  return { manifest, entries }
}

/** Every line exactly as this Seti's export writes one, or the whole file is refused. */
async function strictLines(lines: readonly string[]): Promise<TranscriptEntry[]> {
  const chain = importChain()
  const entries: TranscriptEntry[] = []
  for (const [index, line] of lines.entries()) {
    const at = index + 2
    const checked = strictEntry(json(line, at))
    const refusal = checked.entry === null ? checked.refusal : chain.refusal(checked.entry)
    if (refusal !== null || checked.entry === null) {
      throw refused(`Line ${String(at)} of the agent file ${refusal ?? 'is not valid'}`)
    }
    entries.push(checked.entry)
    if (at % YIELD_EVERY === 0) {
      await setImmediate()
    }
  }
  return entries
}

/**
 * The lines of a version 1 file, made before an export cut what the chat hides, cut now as an
 * export cuts them: cutting only removes, and the result passes the same checks.
 */
async function cutLines(lines: readonly string[]): Promise<TranscriptEntry[]> {
  const cut = exportChain()
  const entries: TranscriptEntry[] = []
  for (const [index, line] of lines.entries()) {
    const at = index + 2
    const { entry, broken } = cut.add(json(line, at))
    if (broken !== null) {
      throw refused(`Line ${String(at)} of the agent file ${broken}`)
    }
    if (entry !== null) {
      entries.push(entry)
    }
    if (at % YIELD_EVERY === 0) {
      await setImmediate()
    }
  }
  const chain = importChain()
  const wrong = entries.map((entry) => chain.refusal(entry)).find((refusal) => refusal !== null)
  if (wrong !== undefined) {
    throw refused(`The agent file's conversation ${wrong}`)
  }
  return entries
}
