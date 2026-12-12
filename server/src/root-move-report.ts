import fs from 'node:fs'
import path from 'node:path'
import readline from 'node:readline'
import type { Task } from '@seti/shared'
import { CLAUDE_HOME } from './config.js'
import { sandboxDirOf } from './owned-dirs.js'
import { folderIndex, within, withinFolder } from './path-within.js'
import { rewritten, type RootMovePlan } from './root-move-plan.js'
import { projectSlug } from './sandbox-mounts.js'
import { sandboxHiddenPaths } from './sandbox.js'
import { sandboxContext } from './session-options.js'
import { sandboxPolicy } from './store/sandbox.js'
import { workspaceDir } from './workspace/dir.js'

/** How far back a session counts as recent for the paths it worked in. */
const RECENT_MS = 30 * 24 * 60 * 60_000
/** The most recent transcripts read per agent. */
const TRANSCRIPTS_MAX = 20
/** How much of an entry is looked at for its working directory, which comes before its message. */
const ENTRY_HEAD = 4096
/** An entry's own `cwd` field: the first key of that name before any nested object opens. */
const ENTRY_CWD = /^\{[^{]*?"cwd":"((?:[^"\\]|\\.)*)"/

/** The extra folders, read-only ones and repos included, that are not moved and stay as mounts. */
export function keptFolders(task: Task, plan: Pick<RootMovePlan, 'rewrites'> | null): string[] {
  const extra = [...task.dirs, ...task.read_dirs, ...task.repos.map((repo) => repo.dir)]
  const kept = extra.filter((dir) => {
    const moved = plan !== null && rewritten(dir, plan.rewrites) !== dir
    return !moved && (task.root === null || !within(dir, task.root))
  })
  return [...new Set(kept)]
}

/**
 * The home's top-level folders without a dot that a sandbox with home access shows, as the
 * sandbox lists them: hidden paths and the folders holding Seti's or Claude Code's data left out.
 */
export async function homeFoldersShown(
  home: string,
  hidden: readonly string[],
  own: { setiHome: string; claudeHome: string },
): Promise<string[]> {
  const secret = folderIndex(hidden)
  const entries = fs.existsSync(home) ? await fs.promises.readdir(home, { withFileTypes: true }) : []
  return entries
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
    .map((entry) => path.join(home, entry.name))
    .filter((dir) => !secret.within(dir) && !withinFolder(own.setiHome, dir) && !withinFolder(own.claudeHome, dir))
    .toSorted((a, b) => a.localeCompare(b, 'en'))
}

/** The home folders the agent's sandbox shows now and loses with home access; none without. */
export async function homeFoldersOf(task: Task): Promise<string[]> {
  if (!task.home_access) {
    return []
  }
  const ctx = sandboxContext()
  return homeFoldersShown(ctx.home, sandboxHiddenPaths(await sandboxPolicy.get(), ctx), ctx)
}

/** The working directories a transcript's entries record, read from each entry's own field only. */
async function cwdsIn(file: string, into: Set<string>): Promise<void> {
  const lines = readline.createInterface({ input: fs.createReadStream(file), crlfDelay: Infinity })
  for await (const line of lines) {
    const cwd = ENTRY_CWD.exec(line.slice(0, ENTRY_HEAD))?.[1]
    if (cwd !== undefined) {
      try {
        into.add(JSON.parse(`"${cwd}"`) as string)
      } catch {
        // an entry whose field is not a JSON string names no folder
      }
    }
  }
}

/** The plain transcripts directly in a project folder, changed since `since`. */
async function recentTranscripts(dir: string, since: number): Promise<{ file: string; at: number }[]> {
  const all = fs.existsSync(dir) ? await fs.promises.readdir(dir) : []
  const names = all.filter((name) => name.endsWith('.jsonl'))
  return names.flatMap((name) => {
    const file = path.join(dir, name)
    const stat = fs.lstatSync(file, { throwIfNoEntry: false })
    return stat?.isFile() === true && stat.mtimeMs >= since ? [{ file, at: stat.mtimeMs }] : []
  })
}

/** The project folders the agent's sessions are filed under: its folders' and those below. */
async function projectFolders(task: Task, plan: Pick<RootMovePlan, 'work'> | null): Promise<string[]> {
  const projects = path.join(CLAUDE_HOME, 'projects')
  const exact = new Set([task.cwd, ...task.dirs].map(projectSlug))
  const prefix = plan?.work === null || plan?.work === undefined ? null : `${projectSlug(plan.work.from)}-`
  const names = fs.existsSync(projects) ? await fs.promises.readdir(projects) : []
  return names
    .filter((name) => exact.has(name) || (prefix !== null && name.startsWith(prefix)))
    .map((name) => path.join(projects, name))
}

/**
 * The folders the agent's recent sessions worked in that lie outside its own folders, from the
 * working directory each transcript entry records, never from what a message says; for the
 * operator to settle before access outside its folders goes.
 */
export async function outsidePaths(task: Task, plan: Pick<RootMovePlan, 'work' | 'root'> | null): Promise<string[]> {
  const own = [
    task.cwd,
    ...task.dirs,
    ...task.read_dirs,
    ...task.repos.map((repo) => repo.dir),
    workspaceDir(task.id),
    sandboxDirOf(task.id),
    ...(task.root === null ? [] : [task.root]),
    ...(plan === null ? [] : [plan.root, ...(plan.work === null ? [] : [plan.work.from])]),
  ]
  const ownIndex = folderIndex(own)
  const since = Date.now() - RECENT_MS
  const found = await Promise.all((await projectFolders(task, plan)).map(async (dir) => recentTranscripts(dir, since)))
  const transcripts = found
    .flat()
    .toSorted((a, b) => b.at - a.at)
    .slice(0, TRANSCRIPTS_MAX)
  const cwds = new Set<string>()
  for (const { file } of transcripts) {
    await cwdsIn(file, cwds)
  }
  return [...cwds].filter((cwd) => !ownIndex.within(cwd)).toSorted((a, b) => a.localeCompare(b, 'en'))
}
