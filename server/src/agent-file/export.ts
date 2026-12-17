import fs from 'node:fs'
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
  type AgentFilePart,
  type AgentFileRepo,
  type Task,
} from '@seti/shared'
import type { z } from 'zod'
import { audit } from '../audit.js'
import { CLAUDE_HOME, SETI_SOURCE_DIR } from '../config.js'
import { reposIn } from '../git-state.js'
import { HttpError } from '../http.js'
import { productVersionOf } from '../product-version.js'
import { finishedTurns, hasSummary } from '../runtimes/claude/transcript-chain.js'
import type { TranscriptEntry } from '../runtimes/claude/transcript-entries.js'
import { transcriptOf } from '../session-files.js'
import { cloneHead } from '../sweeps/clone-places.js'
import { openTranscript } from './transcript-reader.js'
import { EXPORT_LIMITS, exportableParts, partEntries, type ExportLimits, type ExportPart } from './transcript-scan.js'

const gzip = promisify(zlib.gzip)

/** What an export reads besides the transcript; tests replace it. */
export interface ExportDeps {
  repos: (cwd: string) => Promise<AgentFileRepo[]>
  version: () => string
  now: () => Date
  limits: ExportLimits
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
  limits: EXPORT_LIMITS,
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
  /** How much of the conversation the file holds. */
  part: AgentFilePart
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
async function manifestOf(task: Task, deps: ExportDeps, part: ExportPart): Promise<AgentFileManifest> {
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
    part: part.since === null ? 'whole' : 'since_compaction',
    since: part.since,
  })
}

/** The file for one part, or null when even packed it is past what an import takes. */
async function packed(task: Task, deps: ExportDeps, part: ExportPart, entries: readonly TranscriptEntry[]) {
  const manifest = await manifestOf(task, deps, part)
  const text = `${[manifest, ...entries].map((line) => JSON.stringify(line)).join('\n')}\n`
  const unpacked = Buffer.byteLength(text)
  const body = unpacked > AGENT_FILE_LIMITS.unpackedBytes ? null : await gzip(text)
  return body === null || body.length > deps.limits.packedBytes ? null : { manifest, body, unpacked }
}

const NO_SUMMARY =
  "This agent's last compaction left no summary Seti can carry, so the moved agent would not " +
  'remember what came before it. Nothing was exported.'

const TOO_LONG_PACKED =
  "This agent's conversation is too long to export, even since its last compaction. Compact it " +
  'again, then export: the file holds the conversation since the newest compaction.'

/** The agent whose export runs now; one runs at a time, since one may scan gigabytes. */
let running: string | null = null

/**
 * One gzip file holding the agent's manifest and its Claude Code conversation, the user's own
 * download: no folder contents, settings, access, credentials or other agents' chat. It holds
 * the whole conversation when that fits what an import takes, else the part since the last
 * compaction, which is all the agent remembers there too, and it ends at the agent's last
 * finished reply.
 */
export async function exportAgent(
  task: Task,
  deps: ExportDeps = exportDeps,
  signal?: AbortSignal,
): Promise<ExportedAgent> {
  refuseBusy(task)
  running = task.id
  try {
    return await exportFile(task, deps, signal)
  } finally {
    running = null
  }
}

/** Refuses an agent mid-turn, whose file would end inside it, and a second export at once. */
function refuseBusy(task: Task): void {
  if (task.status === 'running' || task.status === 'waiting') {
    throw new HttpError(409, 'This agent is in the middle of a turn. Let it finish or stop it, then export it.')
  }
  if (running === task.id) {
    throw new HttpError(409, 'An export of this agent is already running; wait for its file.')
  }
  if (running !== null) {
    throw new HttpError(409, 'Seti is exporting another agent; export this one when that file is ready.')
  }
}

async function exportFile(task: Task, deps: ExportDeps, signal: AbortSignal | undefined): Promise<ExportedAgent> {
  const opened = openTranscript(exportSource(task), deps.limits.readMax)
  try {
    const plan = { lineBytes: deps.limits.lineBytes, deadline: Date.now() + deps.limits.readMs, signal }
    for (const part of await exportableParts(opened, plan, deps.limits)) {
      const read = await partEntries(opened, plan, part, deps.limits)
      const entries = read.slice(0, finishedTurns(read))
      if (entries.length === 0) {
        throw new HttpError(409, 'This agent has no finished reply to export yet.')
      }
      if (part.since !== null && !hasSummary(entries)) {
        throw new HttpError(409, NO_SUMMARY)
      }
      const file = await packed(task, deps, part, entries)
      if (file !== null) {
        await auditExport(task, file, entries.length)
        return { name: agentFileName(task.title), body: file.body, part: file.manifest.part }
      }
    }
    throw new HttpError(413, TOO_LONG_PACKED)
  } finally {
    fs.closeSync(opened.fd)
  }
}

interface Packed {
  manifest: AgentFileManifest
  body: Buffer
  unpacked: number
}

async function auditExport(task: Task, file: Packed, messages: number): Promise<void> {
  const { manifest, body, unpacked } = file
  const since = manifest.since === null ? '' : `, since its compaction at ${manifest.since}`
  await audit.record({
    actor: 'user',
    kind: 'task.exported',
    subject_type: 'task',
    subject_id: task.id,
    summary: `Exported agent "${task.title}" to a file (${formatBytes(body.length)}${since})`,
    detail: {
      title: task.title,
      part: manifest.part,
      ...(manifest.since === null ? {} : { since: manifest.since }),
      messages,
      bytes: body.length,
      unpacked_bytes: unpacked,
      repos: manifest.repos.length,
    },
  })
}
