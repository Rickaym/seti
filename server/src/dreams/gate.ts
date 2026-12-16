import fs from 'node:fs/promises'
import path from 'node:path'
import type { ToolCall, ToolKind } from '@seti/shared'
import { within } from '../path-within.js'
import { readOnly } from '../policy/read-only.js'
import { credentialFindings } from '../scrub.js'
import { asText, MEMORY_CAP } from './memory-files.js'
import { addedKinds } from './note-filter.js'

/** The tool server a dream reports through, and its one tool. */
export const DREAM_SERVER = 'dream'
export const DREAM_REPORT = 'dream_report'
/** The tool a dream proposes unused files for the trash with, served only when Seti listed some. */
export const DREAM_PROPOSE = 'dream_propose'

/** Where a dream works, as its sandbox shows the paths. */
export interface DreamPlaces {
  cwd: string
  home: string
  /** Every folder the dream may read: its working folders, workspace and memory folders. */
  readable: readonly string[]
  /** The agent's own memory folder, which the dream may write. */
  memory: string
  /** The night's dream folder, which the dream may write. */
  night: string
  /** The key of every sensitive value memory held before the dream, which it may keep. */
  known?: ReadonlySet<string>
}

/** A refusal the model can act on, or null to let the call run. */
export type GateAnswer = string | null

/** Git subcommands that only read, which the workspace review uses; any flag but an output one. */
const GIT_READS = /^(status|log|diff|show|rev-parse|branch|for-each-ref|worktree list|stash list|remote)\b/
const PLAIN_WORD = /^[\w./@:=+,%-]+$/

/** `git [-C <folder>] <read subcommand> ...` with plain words and a folder the dream may read. */
function gitRead(command: string, places: DreamPlaces): boolean {
  const words = command.trim().split(/\s+/)
  if (words[0] !== 'git' || !words.every((word) => PLAIN_WORD.test(word))) {
    return false
  }
  let rest = words.slice(1)
  if (rest[0] === '-C') {
    const dir = path.resolve(places.cwd, rest[1] ?? '')
    if (!places.readable.some((root) => within(dir, root))) {
      return false
    }
    rest = rest.slice(2)
  }
  const line = rest.join(' ')
  const changes =
    /^(branch|remote|stash list|worktree list)\b/.test(line) && /\s-[dDmMcC]\b|\s--(delete|move|copy)\b/.test(line)
  return GIT_READS.test(line) && !changes && !rest.some((word) => /^--(output|ext-diff|textconv|no-index)/.test(word))
}

function shellAnswer(call: ToolCall, places: DreamPlaces): GateAnswer {
  const command = call.shell?.action === 'run' ? (call.shell.command ?? '') : ''
  const context = {
    mode: 'ask' as const,
    rules: [],
    cwd: places.cwd,
    dirs: places.readable,
    home: places.home,
    classifier: false,
  }
  if (command !== '' && (readOnly(command, context) || gitRead(command, places))) {
    return null
  }
  return 'A dream runs only commands that read, one at a time on named paths, without globs, redirections or chains: ls, cat, head, tail, wc, stat, du, diff, grep, find without actions, and git status, log, diff, show, branch, worktree list and stash list. List and read files with Glob, Grep and Read, and write memory with Write or Edit.'
}

/** Entries a look at the memory folder reads; past them it counts as over its limit. */
const FOLDER_ENTRIES_MAX = 4 * MEMORY_CAP.files

/** Bytes and files the memory folder holds now, as the host sees it; null past what a look reads. */
async function folderSize(dir: string): Promise<{ bytes: number; files: number } | null> {
  let bytes = 0
  let files = 0
  let seen = 0
  const queue = [dir]
  for (let at = queue.pop(); at !== undefined; at = queue.pop()) {
    const entries = await fs.readdir(at, { withFileTypes: true }).catch(() => [])
    seen += entries.length
    if (seen > FOLDER_ENTRIES_MAX) {
      return null
    }
    for (const entry of entries) {
      const full = path.join(at, entry.name)
      if (entry.isDirectory()) {
        queue.push(full)
      } else if (entry.isFile()) {
        files += 1
        bytes += (await fs.stat(full)).size
      }
    }
  }
  return { bytes, files }
}

/** The text a change puts in place, and the size it adds at most. */
function growth(change: NonNullable<ToolCall['edit']>['changes'][number], current: number): number {
  const after = Buffer.byteLength(change.after ?? '')
  return change.op === 'write' ? after - current : Math.max(0, after - Buffer.byteLength(change.before ?? ''))
}

interface Change {
  file: string
  change: NonNullable<ToolCall['edit']>['changes'][number]
}

/** Why one file change is refused, or null; the memory folder is checked on the host. */
async function changeAnswer({ file, change }: Change, places: DreamPlaces, hostMemory: string): Promise<GateAnswer> {
  const inMemory = within(file, places.memory)
  if (!inMemory && !within(file, places.night)) {
    return `A dream writes only its memory folder, ${places.memory}. Everything else is read-only; put what matters in the report.`
  }
  if (
    path
      .relative(inMemory ? places.memory : places.night, file)
      .split('/')
      .some((part) => part.startsWith('.'))
  ) {
    return 'A dream does not write hidden files or folders.'
  }
  if (credentialFindings(change.after ?? '').length > 0) {
    return 'That text holds a credential. Memory never keeps credentials: leave the value out and say where it lives instead.'
  }
  const host = path.join(hostMemory, path.relative(places.memory, file))
  return inMemory ? memoryAnswer(host, change, hostMemory, places.known ?? new Set()) : null
}

/** The start of the refusal for a memory line that holds a contact, a secret or a credential path. */
const SENSITIVE = 'Memory never keeps contact details, secrets or credential paths; that text adds a line holding:'

/** Why a change to a memory file is refused: not text, a sensitive line, or the folder's limit. */
async function memoryAnswer(
  host: string,
  change: Change['change'],
  hostMemory: string,
  known: ReadonlySet<string>,
): Promise<GateAnswer> {
  const existing = await fs.readFile(host).catch((e: unknown) => {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') {
      return null
    }
    throw e
  })
  const text = existing === null ? '' : asText(existing)
  if (text === null) {
    return 'That file is not text; a dream changes only text files.'
  }
  const kinds = addedKinds(change.op === 'write' ? text : (change.before ?? ''), change.after ?? '', known)
  if (kinds.length > 0) {
    return `${SENSITIVE} ${kinds.join(', ')}. Write the line without it, such as "call the vendor's support line" or "the deploy key file", or leave it out.`
  }
  const now = await folderSize(hostMemory)
  const files = (now?.files ?? Infinity) + (existing === null ? 1 : 0)
  if (
    now === null ||
    now.bytes + growth(change, existing?.length ?? 0) > MEMORY_CAP.bytes ||
    files > MEMORY_CAP.files
  ) {
    return `The memory folder would pass its limit of ${String(MEMORY_CAP.bytes / 1024)} KB or ${String(MEMORY_CAP.files)} files. Merge and shorten instead.`
  }
  return null
}

async function editAnswer(call: ToolCall, places: DreamPlaces, hostMemory: string): Promise<GateAnswer> {
  const changes = call.edit?.changes ?? []
  if (changes.length === 0) {
    return 'That edit names no file.'
  }
  for (const change of changes) {
    const file = path.resolve(places.cwd, change.path)
    const answer =
      change.op === 'write' || change.op === 'update'
        ? await changeAnswer({ file, change }, places, hostMemory)
        : 'A dream does not delete or move files.'
    if (answer !== null) {
      return answer
    }
  }
  return null
}

type Decide = (call: ToolCall, places: DreamPlaces, hostMemory: string) => GateAnswer | Promise<GateAnswer>

/** The kinds of call a dream may make; every other kind is refused. */
const BY_KIND: Partial<Record<ToolKind, Decide>> = {
  read: () => null,
  search: (call) => (call.search?.tools === true ? 'A dream has no tools to search for.' : null),
  edit: editAnswer,
  shell: (call, places) => shellAnswer(call, places),
  mcp: (call) =>
    call.mcp?.server === DREAM_SERVER && (call.mcp.tool === DREAM_REPORT || call.mcp.tool === DREAM_PROPOSE)
      ? null
      : 'A dream has no tool servers but its report.',
}

/**
 * Decides a dream's tool call by itself, whatever any other check says: reads anywhere the
 * sandbox shows, writes only inside the memory and night folders and without a credential or
 * past the memory limit, shell lines that only read, and the report; nothing else.
 */
export async function dreamGate(call: ToolCall, places: DreamPlaces, hostMemory: string): Promise<GateAnswer> {
  const decide = BY_KIND[call.kind]
  return decide === undefined
    ? `A dream cannot use ${call.name}: it reads, writes its memory folder and reports, and nothing else.`
    : decide(call, places, hostMemory)
}

/** The kinds of call a dream's gate refuses, by the start of the refusal it gives. */
const DENIAL_KINDS: [string, string][] = [
  ['A dream runs only commands that read', 'shell'],
  ['A dream writes only its memory folder', 'write_outside'],
  ['A dream does not write hidden', 'hidden'],
  ['That text holds a credential', 'credential'],
  ['That file is not text', 'not_text'],
  [SENSITIVE, 'sensitive'],
  ['The memory folder would pass its limit', 'memory_limit'],
  ['A dream does not delete or move', 'delete_or_move'],
  ['That edit names no file', 'no_file'],
]

/** The kind of a refusal the gate gave, for counting without the call's arguments. */
export function denialKind(refusal: string): string {
  return DENIAL_KINDS.find(([start]) => refusal.startsWith(start))?.[1] ?? 'tool'
}
