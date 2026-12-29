import fs from 'node:fs'
import path from 'node:path'
import type { ArchivedFolder, RestoredFolder, Task, TaskFilesBundle } from '@seti/shared'
import { agentPaths, workFolderOf } from './agent-paths.js'
import {
  freeInRoot,
  isRooted,
  removeRoot,
  rootBlocker,
  rootFolderNamed,
  rootForRestore,
  rootOfFolder,
  undoRoot,
} from './archive-root.js'
import { surveySources, type Source } from './archive-survey.js'
import { checkBundle, pack, unpack } from './archive-tar.js'
import { audit } from './audit.js'
import { busyReason } from './busy-dirs.js'
import { ARCHIVE_ROOT } from './config.js'
import { now, tasks } from './db.js'
import { dropOwnedDir } from './drop-owned-dir.js'
import { errorText } from './error-text.js'
import { directoryBytes } from './git.js'
import { OWNED_ROOTS, removalRefusal, removeOwnedDir, removeWorktree, type OwnedRoot } from './owned-dirs.js'
import { removeRootLinks } from './root-move-links.js'
import { stopTaskProbes } from './runtimes/claude/probe-launch.js'
import { taskArchives } from './store/archive.js'
import { taskLocation } from './store/task-location.js'
import { inLane } from './task-lane.js'
import { removeTaskSandbox } from './task-sandbox.js'
import { releaseWorkspace } from './workspace/dir.js'

export const bundleDir = (taskId: string) => path.join(ARCHIVE_ROOT, taskId)
export const patchesDir = (taskId: string) => path.join(bundleDir(taskId), 'patches')

/** One bundle per archiving, named for its time, so a leftover never stands in for another. */
const bundleFile = (taskId: string, archivedAt: string) =>
  path.join(bundleDir(taskId), `files-${archivedAt.replace(/\D/g, '')}.tar.zst`)

const ROOT_OF: Record<ArchivedFolder['kind'], OwnedRoot> = { scratch: 'scratch', workspace: 'workspace' }

/** The folders Seti made for the task that are on disk now: its scratch folder and workspace. */
function sourcesOf(task: Task): Source[] {
  const scratch = workFolderOf(task)
  const { files } = agentPaths(task)
  const sources: Source[] = []
  if (scratch !== null && fs.existsSync(scratch)) {
    sources.push({ kind: 'scratch', dir: scratch })
  }
  if (fs.existsSync(files)) {
    sources.push({ kind: 'workspace', dir: files })
  }
  return sources
}

/** Makes the task's bundle folder, refusing one that is not a plain folder in the archive root. */
export function ensureBundleDir(taskId: string): string {
  const dir = bundleDir(taskId)
  fs.mkdirSync(ARCHIVE_ROOT, { recursive: true, mode: 0o700 })
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { mode: 0o700 })
  }
  const refusal = removalRefusal(dir, 'archive', [])
  if (refusal !== null) {
    throw new Error(refusal)
  }
  return dir
}

function bytesIn(dir: string): number {
  if (!fs.existsSync(dir)) {
    return 0
  }
  return fs
    .readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .reduce((sum, entry) => sum + fs.statSync(path.join(entry.parentPath, entry.name)).size, 0)
}

async function others(taskId: string): Promise<Task[]> {
  return (await tasks.listAll()).filter((task) => task.id !== taskId)
}

/** Why one of the folders must stay where it is now, or null when all of them may be packed. */
async function blocker(sources: readonly Source[], task: Task): Promise<string | null> {
  const rest = await others(task.id)
  if (isRooted(task)) {
    return rootBlocker(task, rest)
  }
  for (const source of sources) {
    if (path.basename(source.dir).startsWith('-')) {
      return `${source.dir} has a name tar would read as an option`
    }
    const refusal = removalRefusal(source.dir, ROOT_OF[source.kind], rest) ?? (await busyReason(source.dir))
    if (refusal !== null) {
      return refusal
    }
  }
  return null
}

function record(state: TaskFilesBundle['state'], taskId: string, folders: ArchivedFolder[], reason: string | null) {
  const dir = bundleDir(taskId)
  const bytes = bytesIn(dir)
  return { state, reason, path: bytes > 0 ? dir : null, bytes, folders, at: now() } satisfies TaskFilesBundle
}

async function removeSources(task: Task, sources: readonly Source[]): Promise<string | null> {
  const rest = await others(task.id)
  if (isRooted(task)) {
    return removeRoot(task, rest)
  }
  for (const source of sources) {
    if (source.kind === 'workspace') {
      await releaseWorkspace(task.id)
    }
    const refusal = await removeOwnedDir(source.dir, ROOT_OF[source.kind], rest)
    if (refusal !== null) {
      return refusal
    }
  }
  return null
}

/**
 * A bundle left by an earlier try: when it holds the folders still on disk, only those go. One
 * that lacks something is packed again, unless it is the only copy of a folder already removed.
 */
async function finishEarlier(task: Task, file: string, sources: readonly Source[]): Promise<TaskFilesBundle> {
  const { kept } = await surveySources(sources)
  const found = await checkBundle(file, kept)
  const checks = sources.flatMap((source) => found.get(path.basename(source.dir)) ?? [])
  const lacking = checks.find((check) => check.whole && check.missing !== null)
  if (lacking !== undefined && [...found.values()].every((check) => check.whole)) {
    return packSources(task, file, sources)
  }
  const folders: ArchivedFolder[] = [...found.keys()].flatMap((name): ArchivedFolder[] => {
    if (isRooted(task)) {
      const folder = rootFolderNamed(task, name)
      return folder === null ? [] : [folder]
    }
    return name === task.id
      ? [{ kind: 'workspace', dir: agentPaths(task).files, bytes: null }]
      : [{ kind: 'scratch', dir: path.join(OWNED_ROOTS.scratch, name), bytes: null }]
  })
  if (lacking !== undefined) {
    return record('pending', task.id, folders, `the bundle ${file} does not hold ${lacking.missing ?? ''}`)
  }
  const refusal = (await blocker(sources, task)) ?? (await removeSources(task, sources))
  return record(refusal === null ? 'bundled' : 'pending', task.id, folders, refusal)
}

async function packSources(task: Task, file: string, sources: readonly Source[]): Promise<TaskFilesBundle> {
  const refusal = await blocker(sources, task)
  if (refusal !== null) {
    return record(
      'pending',
      task.id,
      sources.map((source) => ({ ...source, bytes: null })),
      refusal,
    )
  }
  const sized = await Promise.all(
    sources.map(async (source) => ({ kind: source.kind, dir: source.dir, bytes: await directoryBytes(source.dir) })),
  )
  ensureBundleDir(task.id)
  const partial = `${file}.partial`
  try {
    const { kept, leftOut } = await surveySources(sources)
    await pack(
      partial,
      sources.map((source) => source.dir),
      leftOut,
    )
    const checks = [...(await checkBundle(partial, kept)).values()]
    const lacking = checks.find((check) => check.missing !== null)
    if (lacking !== undefined) {
      throw new Error(`the bundle came out without ${lacking.missing ?? ''}`)
    }
    fs.renameSync(partial, file)
  } catch (e) {
    fs.rmSync(partial, { force: true })
    return record('pending', task.id, sized, `packing failed: ${errorText(e)}`)
  }
  const removal = await removeSources(task, sources)
  return record(removal === null ? 'bundled' : 'pending', task.id, sized, removal)
}

async function auditBundled(task: Task, files: TaskFilesBundle): Promise<void> {
  const freed = files.folders.reduce((sum, folder) => sum + (folder.bytes ?? 0), 0)
  await audit.record({
    actor: 'system',
    kind: 'task.files_archived',
    subject_type: 'task',
    subject_id: task.id,
    summary: `Packed the folders of archived agent "${task.title}" into ${String(files.bytes)} bytes`,
    detail: {
      title: task.title,
      bundle: files.path,
      bytes: files.bytes,
      freed_bytes: freed,
      folders: files.folders.map((folder) => folder.dir),
    },
  })
}

/**
 * Packs an archived task's scratch folder and workspace into one tar.zst under the archive root,
 * then removes them. A folder in use, locked or not plainly the task's own stays, and the files
 * are left pending for the lifecycle sweep to try again. Null when the task is not archived.
 */
export async function bundleTaskFiles(taskId: string): Promise<TaskFilesBundle | null> {
  return oneAtATime(async () => packInLane(taskId))
}

let packing: Promise<unknown> = Promise.resolve()

/** Packs one bundle at a time, so archiving many agents at once runs one tar, not dozens. */
async function oneAtATime<T>(work: () => Promise<T>): Promise<T> {
  const run = packing.then(work, work)
  packing = run.catch(() => undefined)
  return run
}

async function packInLane(taskId: string): Promise<TaskFilesBundle | null> {
  return inLane(taskId, async () => {
    const [task, archive] = await Promise.all([tasks.get(taskId), taskArchives.get(taskId)])
    if (task === undefined || archive === undefined) {
      return null
    }
    if (task.archived_at === null) {
      return null
    }
    if (archive.files !== null && archive.files.state !== 'pending') {
      return archive.files
    }
    const sources = sourcesOf(task)
    const file = bundleFile(task.id, archive.archived_at)
    let files: TaskFilesBundle
    if (fs.existsSync(file)) {
      files = await finishEarlier(task, file, sources)
    } else if (sources.length === 0) {
      files = record('none', task.id, [], null)
    } else {
      files = await packSources(task, file, sources)
    }
    await taskArchives.setFiles(task.id, files)
    if (files.state === 'bundled') {
      await auditBundled(task, files)
    }
    return files
  })
}

export interface Unpacked {
  folders: RestoredFolder[]
  /** Removes what this restore unpacked, when the rest of the restore failed. */
  undo: () => Promise<void>
  /** Drops the bundle once every folder is back; else keeps it for the user. */
  finish: () => Promise<void>
}

/** Unpacks an archived task's folders where they were; a folder something took meanwhile stays. */
export async function unpackTaskFiles(
  taskId: string,
  archive: { files: TaskFilesBundle | null; archived_at: string },
): Promise<Unpacked> {
  const { files } = archive
  const file = bundleFile(taskId, archive.archived_at)
  const noop = async () => {
    await Promise.resolve()
  }
  if (files?.state !== 'bundled' || !fs.existsSync(file)) {
    return { folders: [], undo: noop, finish: noop }
  }
  const made: { dir: string; root: OwnedRoot }[] = []
  const folders: RestoredFolder[] = []
  const undo = async () => {
    for (const { dir, root } of made) {
      await (root === 'agents' ? undoRoot(dir) : dropOwnedDir(dir, root))
    }
  }
  try {
    for (const folder of files.folders) {
      const restored = await unpackFolder(taskId, file, folder, made)
      folders.push({ dir: folder.dir, restored })
    }
  } catch (e) {
    await undo()
    throw e
  }
  const finish = async () => {
    if (folders.every((folder) => folder.restored)) {
      fs.rmSync(file)
      fs.rmSync(patchesDir(taskId), { recursive: true, force: true })
      if (fs.readdirSync(bundleDir(taskId)).length === 0) {
        await dropOwnedDir(bundleDir(taskId), 'archive')
      }
    }
  }
  return { folders, undo, finish }
}

/** Removes an agent's scratch folder and workspace in the older layout; answers each refusal. */
async function removeOlderFolders(task: Task, rest: readonly Task[]): Promise<(string | null)[]> {
  const left: (string | null)[] = []
  const scratch = workFolderOf(task)
  if (scratch !== null && fs.existsSync(scratch)) {
    left.push(await removeOwnedDir(scratch, 'scratch', rest))
  }
  await releaseWorkspace(task.id)
  const { files } = agentPaths(task)
  if (fs.existsSync(files)) {
    left.push(await removeOwnedDir(files, 'workspace', rest))
  }
  return left
}

/**
 * Unpacks one folder where it was when that place is free: right in its owned root, or in its
 * agent's root, made again first when the agent's archiving removed it. Answers whether it did.
 */
async function unpackFolder(
  taskId: string,
  file: string,
  folder: ArchivedFolder,
  made: { dir: string; root: OwnedRoot }[],
): Promise<boolean> {
  const agentRoot = rootOfFolder(folder.dir)
  if (agentRoot !== null) {
    if (rootForRestore(taskId, agentRoot)) {
      made.push({ dir: agentRoot, root: 'agents' })
    }
    const free = await freeInRoot(folder.dir)
    if (free) {
      await unpack(file, folder.dir)
    }
    return free
  }
  const root = ROOT_OF[folder.kind]
  const free = path.dirname(folder.dir) === OWNED_ROOTS[root] && !fs.existsSync(folder.dir)
  if (free) {
    fs.mkdirSync(OWNED_ROOTS[root], { recursive: true })
    await unpack(file, folder.dir)
    made.push({ dir: folder.dir, root })
  }
  return free
}

/**
 * Removes a deleted task's scratch folder, workspace and archive bundle, each checked to be the
 * task's own first, or a rooted task's whole root. Returns what it left and why, such as a folder
 * another agent uses.
 */
export async function removeTaskFolders(task: Task): Promise<string[]> {
  return inLane(task.id, async () => {
    const rest = await others(task.id)
    const left = isRooted(task) ? [await removeRoot(task, rest)] : await removeOlderFolders(task, rest)
    if (fs.existsSync(bundleDir(task.id))) {
      left.push(await removeOwnedDir(bundleDir(task.id), 'archive', []))
    }
    return left.filter((refusal) => refusal !== null)
  })
}

/**
 * Removes a deleted task's sandbox state, its folders and the worktrees Seti made for it (also
 * those taken off it). A folder another agent uses, or a process works in, stays and is logged.
 */
export async function removeTaskFiles(task: Task): Promise<void> {
  await stopTaskProbes(task.id)
  await removeRootLinks(task)
  await removeTaskSandbox(task.id)
  const left = await removeTaskFolders(task)
  const rest = await others(task.id)
  for (const worktree of await taskLocation.worktrees(task.id)) {
    const refusal = fs.existsSync(worktree.dir)
      ? (removalRefusal(worktree.dir, 'worktrees', rest) ?? (await busyReason(worktree.dir)))
      : null
    if (refusal === null) {
      await removeWorktree(worktree.repo_path, worktree.dir)
    } else {
      left.push(refusal)
    }
  }
  for (const reason of left) {
    process.stdout.write(`delete: kept a folder of task ${task.id}: ${reason}\n`)
  }
}
