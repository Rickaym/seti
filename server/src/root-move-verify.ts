import fs from 'node:fs'
import type { Task } from '@seti/shared'
import { rootEntriesProblem } from './agent-root.js'
import { now as stamp, tasks } from './db.js'
import { errorText } from './error-text.js'
import { agentGitAcross } from './git.js'
import { within } from './path-within.js'
import { bindTests, dockerChecks, probeEngine, type EngineProbe } from './root-move-docker-verify.js'
import { movedFromOf } from './root-move-links.js'
import { loadManifest, lostBefore, transient, type Manifest } from './root-move-manifest.js'
import { rewritten } from './root-move-plan.js'
import {
  check,
  inSandboxChecks,
  projectChecks,
  runInSandbox,
  sessionCheck,
  skipped,
  type SandboxRun,
  type VerifyCheck,
} from './root-move-verify-sandbox.js'
import { realOr, worktreeEntries } from './root-move-worktree.js'
import { auditMove } from './root-move.js'
import { fileContext } from './share-content.js'
import { takeSnapshot } from './share-files.js'
import { shareEnded } from './shares.js'
import { rootMoves, type RootMoveRow } from './store/root-moves.js'
import { sandboxPolicy } from './store/sandbox.js'
import { publicShares, shareRows, type ShareListRow } from './store/shares.js'
import { inLane } from './task-lane.js'

const GIT_TIMEOUT_MS = 30_000

const lstat = (target: string) => fs.lstatSync(target, { throwIfNoEntry: false })

function linkChecks(row: RootMoveRow): VerifyCheck[] {
  return row.links.map((link) => {
    const stat = lstat(link.path)
    const points = stat?.isSymbolicLink() === true && fs.readlinkSync(link.path) === link.target
    if (!points) {
      return check(`old path ${link.path}`, `${link.path} is not the link to ${link.target}`)
    }
    return check(`old path ${link.path}`, fs.existsSync(link.path) ? null : `${link.path} does not resolve`)
  })
}

function kindNow(stat: fs.Stats | undefined): string {
  if (stat === undefined) {
    return 'missing'
  }
  if (stat.isSymbolicLink()) {
    return 'link'
  }
  return stat.isDirectory() ? 'dir' : 'file'
}

/** Every path of the old layout is at its new place, as the same kind of thing. */
function manifestChecks(manifest: Manifest): VerifyCheck[] {
  const rewrites = manifest.folders
    .map(({ from, to }) => ({ from, to }))
    .toSorted((a, b) => b.from.length - a.from.length)
  return manifest.folders.flatMap((folder) =>
    folder.entries.map((entry) => {
      const now = rewritten(entry.path, rewrites)
      const stat = lstat(now)
      const kind = kindNow(stat)
      const name = `${entry.path} at ${now}`
      if (transient(entry)) {
        return kind === 'missing' ? skipped(name, 'a socket or pipe, gone with its process') : check(name, null)
      }
      if (kind !== entry.kind) {
        return check(name, `${now} is ${kind}, was ${entry.kind}`)
      }
      const shrunk = entry.path.endsWith('.jsonl') && stat !== undefined && stat.size < entry.bytes
      return check(name, shrunk ? `${now} is smaller than before` : null)
    }),
  )
}

/** Git works in each clone at its new path, loses no live worktree and stands where it stood. */
async function gitChecks(manifest: Manifest, row: RootMoveRow): Promise<VerifyCheck[]> {
  const work = row.record?.work
  if (work === null || work === undefined) {
    return []
  }
  const checks: VerifyCheck[] = []
  for (const checkout of manifest.checkouts) {
    const dir = rewritten(checkout.path, [work])
    const mount = { write: false, folders: [work.to] }
    const already = lostBefore(checkout, work)
    const problem = await (async () => {
      await agentGitAcross(GIT_TIMEOUT_MS, dir, mount, 'status', '--porcelain')
      const listing = await agentGitAcross(GIT_TIMEOUT_MS, dir, mount, 'worktree', 'list', '--porcelain')
      const head = await agentGitAcross(GIT_TIMEOUT_MS, dir, mount, 'rev-parse', 'HEAD')
      const lost = worktreeEntries(listing).find(
        (entry) => entry.lost && !already.includes(entry.at) && within(realOr(entry.at), realOr(work.to)),
      )
      if (lost !== undefined) {
        return `git lost the worktree ${lost.at}`
      }
      return head === checkout.git?.head ? null : `HEAD is ${head}, was ${checkout.git?.head ?? 'unknown'}`
    })().catch((e: unknown) => errorText(e))
    checks.push(check(`git in ${dir}`, problem))
    checks.push(...already.map((at) => skipped(`worktree ${at} of ${dir}`, 'its folder was gone before the move')))
  }
  return checks
}

/** Why a share serves no page now for a reason the move could not cause; null while it should. */
async function shareIdle(share: ShareListRow, at: string): Promise<string | null> {
  const ended = shareEnded(share, at)
  if (ended === null) {
    return null
  }
  return (await publicShares.page(share.id)) === undefined ? `${ended}, content dropped` : ended
}

/** Each share that should serve still reads its file at the path it records and has its page. */
async function shareChecks(task: Task): Promise<VerifyCheck[]> {
  const shares = (await shareRows.list()).filter((share) => share.task_id === task.id && share.revoked_at === null)
  const files = await fileContext(task.id)
  const at = stamp()
  const checks: VerifyCheck[] = []
  for (const share of shares) {
    const name = `share of ${share.path}`
    const idle = await shareIdle(share, at)
    if (idle !== null) {
      checks.push(skipped(name, idle))
      continue
    }
    const problem = await (async () => {
      const snapshot = takeSnapshot(files, share.root, share.path)
      if (snapshot.real !== share.real_path) {
        return `it now reads ${snapshot.real}, recorded ${share.real_path}`
      }
      return (await publicShares.page(share.id)) === undefined ? 'it has no page to serve' : null
    })().catch((e: unknown) => errorText(e))
    checks.push(check(name, problem))
  }
  return checks
}

async function verifyNow(taskId: string, run: SandboxRun, engine: EngineProbe): Promise<VerifyCheck[]> {
  const task = await tasks.get(taskId)
  const row = await rootMoves.get(taskId)
  if (task === undefined || row?.state !== 'moved' || task.root === null) {
    return [check('the move', 'the agent has no move recorded')]
  }
  const manifest = loadManifest(taskId)
  const sandboxed = task.sandbox && (await sandboxPolicy.get()).enabled
  const docker = row.record?.docker
  const checks = [
    check('the root', rootEntriesProblem(task)),
    ...linkChecks(row),
    ...(manifest === null ? [check('the manifest', 'no manifest was written before the move')] : []),
    ...(manifest === null ? [] : manifestChecks(manifest)),
    ...(manifest === null ? [] : await gitChecks(manifest, row)),
    sessionCheck(task),
    ...(await projectChecks(manifest)),
    ...(await shareChecks(task)),
    ...(await inSandboxChecks(task, {
      manifest,
      movedFrom: (await movedFromOf(task)) ?? null,
      run,
      sandboxed,
      extra: bindTests(docker),
    }).catch((e: unknown) => [check('the sandbox', errorText(e))])),
    ...(await dockerChecks(task, docker, engine, sandboxed)),
  ]
  const failed = checks.filter((each) => each.problem !== null)
  if (failed.length === 0) {
    await rootMoves.verified(task.id, stamp())
  }
  const verdict = failed.length === 0 ? 'all good' : `${String(failed.length)} problem(s)`
  await auditMove(task, 'user', {
    kind: 'task.root_move_verified',
    summary: `Checked the move of task "${task.title}": ${verdict}`,
    detail: {
      root: row.root,
      checks: checks.length,
      problems: failed.map((each) => `${each.check}: ${each.problem ?? ''}`),
    },
  })
  return checks
}

/**
 * Checks a moved agent without running a turn, holding its lane: its root's folders are real,
 * every old path resolves through its link, every path of the manifest is at its new place
 * (transcripts no smaller; a socket or pipe may be gone), git works in each clone and stands
 * where it stood, the transcript the next turn resumes is where the runner looks, every project
 * folder moved, each share that still serves reads its file and has its page, and in its own
 * sandbox, built without its Docker engine, a turn's program starts with a turn's mounts, the old
 * paths resolve, its venvs run and a hard link from its home cache into its working folder works,
 * a turn starts in its working directory, and each path its containers bind is what it was. With
 * Docker on, its engine then starts on the moved storage and lists its containers, starting none.
 * A pass of every check is recorded, which `move-all` asks for.
 */
export async function verifyRootMove(
  taskId: string,
  run: SandboxRun = runInSandbox,
  engine: EngineProbe = probeEngine,
): Promise<VerifyCheck[]> {
  return inLane(taskId, async () => verifyNow(taskId, run, engine))
}
