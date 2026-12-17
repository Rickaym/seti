import path from 'node:path'
import { promisify } from 'node:util'
import zlib from 'node:zlib'
import {
  AGENT_FILE_FORMAT,
  AGENT_FILE_LIMITS,
  AGENT_FILE_SUFFIX,
  AGENT_FILE_VERSION,
  agentFileManifest,
  agentFileRepo,
  clip,
  formatBytes,
  oneLine,
  type AgentFileManifest,
  type AgentFileRepo,
  type Task,
} from '@seti/shared'
import type { z } from 'zod'
import { audit } from '../audit.js'
import { CLAUDE_HOME, SETI_SOURCE_DIR } from '../config.js'
import { reposIn } from '../git-state.js'
import { HttpError } from '../http.js'
import { productVersionOf } from '../product-version.js'
import { exportChain } from '../runtimes/claude/transcript-chain.js'
import type { TranscriptEntry } from '../runtimes/claude/transcript-entries.js'
import { scrubValue } from '../scrub.js'
import { transcriptOf } from '../session-files.js'
import { cloneHead } from '../sweeps/clone-places.js'
import { openTranscript, tooLong, transcriptLines } from './transcript-reader.js'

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

const parsed = (line: string): unknown => {
  try {
    return JSON.parse(line)
  } catch {
    return null
  }
}

/** Why the lines kept so far break a cap an import holds, or null while they fit. */
function overCap(kept: number, bytes: number): string | null {
  if (kept + 1 >= AGENT_FILE_LIMITS.lines) {
    return `over ${String(AGENT_FILE_LIMITS.lines - 1)} lines`
  }
  return bytes > AGENT_FILE_LIMITS.unpackedBytes ? `over ${formatBytes(AGENT_FILE_LIMITS.unpackedBytes)}` : null
}

/** The transcript's lines an agent file carries, credentials redacted, the chain kept whole. */
async function transcriptEntries(file: string): Promise<TranscriptEntry[]> {
  const kept: TranscriptEntry[] = []
  const chain = exportChain()
  let bytes = 0
  let at = 0
  for await (const line of transcriptLines(openTranscript(file))) {
    at += 1
    const { entry, broken } = chain.add(parsed(line))
    if (broken !== null) {
      throw new HttpError(
        409,
        `Line ${String(at)} of this agent's transcript is a message Seti cannot carry: it ${broken}. ` +
          'Nothing was exported.',
      )
    }
    if (entry === null) {
      continue
    }
    bytes += Buffer.byteLength(line)
    const over = overCap(kept.length, bytes)
    if (over !== null) {
      throw tooLong(over)
    }
    kept.push(scrubValue(entry))
  }
  return kept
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

/** The words a manifest field must keep, or null where the agent's own value breaks them. */
const fitting = <T>(schema: z.ZodType<T>, value: unknown): T | null => schema.safeParse(value).data ?? null

/** The manifest, checked against the schema an import holds it to, so the other side takes it. */
async function manifestOf(task: Task, deps: ExportDeps): Promise<AgentFileManifest> {
  const shape = agentFileManifest.shape
  const title = clip(oneLine(task.title), 200).trim()
  return agentFileManifest.parse({
    format: AGENT_FILE_FORMAT,
    version: AGENT_FILE_VERSION,
    seti_version: fitting(shape.seti_version, deps.version()) ?? '0.0.0',
    runtime: 'claude',
    model: fitting(shape.model, task.model ?? task.requested_model),
    title: title === '' ? 'Agent' : title,
    created_at: task.created_at,
    exported_at: deps.now().toISOString(),
    repos: await deps.repos(task.cwd),
  })
}

/**
 * One gzip file holding the agent's manifest and its Claude Code conversation, the user's own
 * download: no folder contents, settings, access, credentials or other agents' chat.
 */
export async function exportAgent(task: Task, deps: ExportDeps = exportDeps): Promise<ExportedAgent> {
  const entries = await transcriptEntries(exportSource(task))
  const manifest = await manifestOf(task, deps)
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
