import fs from 'node:fs'
import path from 'node:path'
import type { RootMoveStep, Task } from '@seti/shared'
import { CLAUDE_HOME } from './config.js'
import { localServers, readHostConfig } from './mcp-borrowed.js'
import { within } from './path-within.js'
import { Lasting, lstat, requireFolder } from './root-move-folders.js'
import { hostClaudeJson } from './sandbox-mcp.js'
import { projectSlug } from './sandbox-mounts.js'

/** A folder of the older layout and its place in the root. */
interface Move {
  from: string
  to: string
}

/** How much of a transcript is read for the folder its session ran in. */
const HEAD_BYTES = 256 * 1024

/** The `cwd` a transcript's first entries record, or null when none does. */
async function transcriptCwd(file: string): Promise<string | null> {
  const handle = await fs.promises.open(file, 'r')
  try {
    const buffer = Buffer.alloc(HEAD_BYTES)
    const { bytesRead } = await handle.read(buffer, 0, HEAD_BYTES, 0)
    for (const line of buffer.subarray(0, bytesRead).toString('utf8').split('\n')) {
      const cwd = /"cwd":"((?:[^"\\]|\\.)*)"/.exec(line)?.[1]
      if (cwd !== undefined) {
        return JSON.parse(`"${cwd}"`) as string
      }
    }
    return null
  } finally {
    await handle.close()
  }
}

/** The folders the sessions in a project folder ran in, by their transcripts. */
async function cwdsOf(dir: string): Promise<Set<string>> {
  const names = (await fs.promises.readdir(dir)).filter((name) => name.endsWith('.jsonl'))
  const cwds = new Set<string>()
  for (const name of names) {
    const file = path.join(dir, name)
    if (lstat(file)?.isFile() !== true) {
      throw new Lasting(`${file} is not a plain file`)
    }
    const cwd = await transcriptCwd(file)
    if (cwd !== null) {
      cwds.add(cwd)
    }
  }
  return cwds
}

/**
 * The folder a project folder belongs to: the one its transcripts ran in, or one of the agent's
 * own folders with its slug when it has no transcript. Null when it belongs to a folder outside
 * the working folder; throws when that cannot be told.
 */
async function ownerOf(dir: string, work: Move, known: ReadonlyMap<string, string>): Promise<string | null> {
  const cwds = [...(await cwdsOf(dir))]
  const [cwd] = cwds
  if (cwds.length > 1) {
    throw new Lasting(`${dir} holds sessions of ${String(cwds.length)} folders`)
  }
  if (cwd !== undefined) {
    if (!within(cwd, work.from)) {
      return null
    }
    if (projectSlug(cwd) !== path.basename(dir)) {
      throw new Lasting(`${dir} holds sessions of ${cwd}, which has another slug`)
    }
    return cwd
  }
  const owner = known.get(path.basename(dir))
  if (owner === undefined) {
    throw new Lasting(`no transcript in ${dir} says which folder it belongs to`)
  }
  return owner
}

/**
 * Every Claude Code project folder of the moved working folder and the folders below it, sessions
 * and auto memory of sub-checkouts and earlier working directories included, each to the slug of
 * its folder's new path. A folder is told by the `cwd` its transcripts record, or, with none, by
 * the slug of one of the agent's own folders; anything else is refused.
 */
export async function projectMoves(
  task: Task,
  work: Move | null,
  rewrite: (dir: string) => string,
): Promise<RootMoveStep[]> {
  const projects = path.join(CLAUDE_HOME, 'projects')
  if (work === null || lstat(projects) === undefined) {
    return []
  }
  const own = [work.from, task.cwd, ...task.dirs, ...task.read_dirs, ...task.repos.map((repo) => repo.dir)]
  const known = new Map(own.filter((dir) => within(dir, work.from)).map((dir) => [projectSlug(dir), dir]))
  const prefix = projectSlug(work.from)
  const names = (await fs.promises.readdir(projects))
    .filter((name) => name === prefix || name.startsWith(`${prefix}-`))
    .toSorted((a, b) => a.localeCompare(b, 'en'))
  const steps: RootMoveStep[] = []
  for (const name of names) {
    const from = requireFolder(path.join(projects, name))
    const owner = await ownerOf(from, work, known)
    if (owner !== null) {
      const to = path.join(projects, projectSlug(rewrite(owner)))
      if (lstat(to) !== undefined) {
        throw new Lasting(`${to} already exists`)
      }
      steps.push({ kind: 'rename', from, to })
    }
  }
  return steps
}

/**
 * Why Claude Code's own MCP servers for a folder in the moved working folder stop the move: the
 * user's `~/.claude.json` keys them by the old path, which the agent's new working directory no
 * longer matches. Names the folders, never the servers' settings.
 */
export function localMcpProblem(work: Move | null): string | null {
  if (work === null) {
    return null
  }
  const dirs = [...localServers(readHostConfig(hostClaudeJson())).values()]
    .flat()
    .filter((dir) => within(dir, work.from))
  const unique = [...new Set(dirs)]
  return unique.length === 0
    ? null
    : `${hostClaudeJson()} has MCP servers of its own for ${unique.join(', ')}; move them to the new path first`
}
