import fs from 'node:fs'
import path from 'node:path'
import readline from 'node:readline'
import { promisify } from 'node:util'
import zlib from 'node:zlib'
import {
  AGENT_FILE_FORMAT,
  AGENT_FILE_LIMITS,
  AGENT_FILE_SUFFIX,
  AGENT_FILE_VERSION,
  agentFileRepo,
  formatBytes,
  type AgentFileManifest,
  type AgentFileRepo,
  type Task,
} from '@seti/shared'
import { audit } from '../audit.js'
import { CLAUDE_HOME, SETI_SOURCE_DIR } from '../config.js'
import { reposIn } from '../git-state.js'
import { HttpError } from '../http.js'
import { productVersionOf } from '../product-version.js'
import { droppedLink, keptEntry, relink, type TranscriptEntry } from '../runtimes/claude/transcript-entries.js'
import { scrubValue } from '../scrub.js'
import { transcriptOf } from '../session-files.js'
import { cloneHead } from '../sweeps/clone-places.js'

const gzip = promisify(zlib.gzip)

/** What an export reads besides the transcript; tests replace it. */
export interface ExportDeps {
  repos: (cwd: string) => Promise<AgentFileRepo[]>
  version: () => string
  now: () => Date
}

/** The GitHub clones in the agent's folder, by where they sit in it, with their branches. */
async function folderRepos(cwd: string): Promise<AgentFileRepo[]> {
  const found = (await reposIn(cwd).catch(() => null)) ?? []
  const repos: AgentFileRepo[] = []
  for (const dir of found.slice(0, AGENT_FILE_LIMITS.repos)) {
    const head = await cloneHead(dir).catch(() => null)
    const relative = path.relative(cwd, dir)
    const place = { path: relative === '' ? '.' : relative, slug: head?.slugs[0] }
    const repo = agentFileRepo.safeParse({ ...place, branch: head?.branch ?? null })
    const plain = repo.success ? repo : agentFileRepo.safeParse({ ...place, branch: null })
    if (plain.success) {
      repos.push(plain.data)
    }
  }
  return repos
}

export const exportDeps: ExportDeps = {
  repos: folderRepos,
  version: () => productVersionOf(SETI_SOURCE_DIR) ?? '0.0.0',
  now: () => new Date(),
}

const tooLong = (what: string) =>
  new HttpError(413, `This agent's conversation is too long to export: ${what}. Compact it first, then export again.`)

const NOT_PLAIN = "This agent's transcript is not a plain file, so Seti does not read it"

const noLink = <T>(open: () => T): T => {
  try {
    return open()
  } catch (e) {
    throw e instanceof Error && 'code' in e && e.code === 'ELOOP' ? new HttpError(409, NOT_PLAIN) : e
  }
}

/** Past this a transcript is not read at all, so one line with no break cannot fill memory. */
const TRANSCRIPT_READ_MAX = 512 * 1024 * 1024

/** Opens the transcript only as the regular file it names, never through a link an agent planted. */
function openTranscript(file: string): number {
  const dir = fs.lstatSync(path.dirname(file), { throwIfNoEntry: false })
  if (dir?.isDirectory() !== true) {
    throw new HttpError(409, "This agent's transcript is not in a plain folder, so Seti does not read it")
  }
  const flags = fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK
  const fd = noLink(() => fs.openSync(file, flags))
  const stat = fs.fstatSync(fd)
  if (!stat.isFile() || stat.size > TRANSCRIPT_READ_MAX) {
    fs.closeSync(fd)
    throw stat.isFile() ? tooLong(`over ${formatBytes(TRANSCRIPT_READ_MAX)} on disk`) : new HttpError(409, NOT_PLAIN)
  }
  return fd
}

const parsed = (line: string): unknown => {
  try {
    return JSON.parse(line)
  } catch {
    return null
  }
}

/** Why the lines kept so far break a cap an import holds, or null while they fit. */
function overCap(line: string, kept: number, bytes: number): string | null {
  if (Buffer.byteLength(line) > AGENT_FILE_LIMITS.lineBytes) {
    return `one message is over ${formatBytes(AGENT_FILE_LIMITS.lineBytes)}`
  }
  if (kept + 1 >= AGENT_FILE_LIMITS.lines) {
    return `over ${String(AGENT_FILE_LIMITS.lines - 1)} lines`
  }
  return bytes > AGENT_FILE_LIMITS.unpackedBytes ? `over ${formatBytes(AGENT_FILE_LIMITS.unpackedBytes)}` : null
}

/** The transcript's lines an agent file carries, credentials redacted, the chain kept whole. */
async function transcriptEntries(file: string): Promise<TranscriptEntry[]> {
  const kept: TranscriptEntry[] = []
  const dropped = new Map<string, string | null>()
  let bytes = 0
  const input = fs.createReadStream('', { fd: openTranscript(file) })
  for await (const line of readline.createInterface({ input, crlfDelay: Infinity })) {
    const value = parsed(line)
    const entry = keptEntry(value)
    if (entry === null) {
      const link = droppedLink(value)
      if (link !== null) {
        dropped.set(...link)
      }
      continue
    }
    bytes += Buffer.byteLength(line)
    const over = overCap(line, kept.length, bytes)
    if (over !== null) {
      input.destroy()
      throw tooLong(over)
    }
    kept.push(scrubValue(entry))
  }
  return relink(kept, dropped)
}

/** A file name from the agent's title: plain lower-case words joined by dashes. */
function agentFileName(title: string): string {
  let slug = ''
  for (const word of title.toLowerCase().split(/[^a-z0-9]+/)) {
    const next = slug === '' ? word : `${slug}-${word}`
    if (word !== '' && next.length <= 60) {
      slug = next
    }
  }
  return `${slug === '' ? 'agent' : slug}${AGENT_FILE_SUFFIX}`
}

export interface ExportedAgent {
  name: string
  body: Buffer
}

/** Refuses what no agent file can hold; returns the transcript an export reads. */
function exportSource(task: Task): string {
  if (task.runtime !== 'claude') {
    throw new HttpError(400, 'Only Claude agents can be exported')
  }
  const file = task.session_id === null ? null : transcriptOf(CLAUDE_HOME, task.session_id, task.cwd)
  if (file === null) {
    throw new HttpError(409, 'This agent has no conversation to export yet')
  }
  return file
}

/**
 * One gzip file holding the agent's manifest and its Claude Code conversation, the user's own
 * download: no folder contents, settings, access, credentials or other agents' chat.
 */
export async function exportAgent(task: Task, deps: ExportDeps = exportDeps): Promise<ExportedAgent> {
  const entries = await transcriptEntries(exportSource(task))
  const manifest: AgentFileManifest = {
    format: AGENT_FILE_FORMAT,
    version: AGENT_FILE_VERSION,
    seti_version: deps.version(),
    runtime: 'claude',
    model: task.model ?? task.requested_model,
    title: task.title,
    created_at: task.created_at,
    exported_at: deps.now().toISOString(),
    repos: await deps.repos(task.cwd),
  }
  const text = `${[manifest, ...entries].map((line) => JSON.stringify(line)).join('\n')}\n`
  const unpacked = Buffer.byteLength(text)
  if (unpacked > AGENT_FILE_LIMITS.unpackedBytes) {
    throw tooLong(`over ${formatBytes(AGENT_FILE_LIMITS.unpackedBytes)}`)
  }
  const body = await gzip(text)
  if (body.length > AGENT_FILE_LIMITS.packedBytes) {
    throw tooLong(`over ${formatBytes(AGENT_FILE_LIMITS.packedBytes)} packed`)
  }
  await audit.record({
    actor: 'user',
    kind: 'task.exported',
    subject_type: 'task',
    subject_id: task.id,
    summary: `Exported agent "${task.title}" to a file (${formatBytes(body.length)})`,
    detail: {
      title: task.title,
      messages: entries.length,
      bytes: body.length,
      unpacked_bytes: unpacked,
      repos: manifest.repos.length,
    },
  })
  return { name: agentFileName(task.title), body }
}
