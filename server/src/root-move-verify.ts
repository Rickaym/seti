import fs from 'node:fs'
import type { Task } from '@seti/shared'
import { rootEntriesProblem } from './agent-root.js'
import { tasks } from './db.js'
import { errorText } from './error-text.js'
import { agentGitAcross } from './git.js'
import { sandboxFor } from './launch-plan.js'
import { loadManifest, type Manifest } from './root-move-manifest.js'
import { rewritten } from './root-move-plan.js'
import { auditMove } from './root-move.js'
import { fileContext } from './share-content.js'
import { takeSnapshot } from './share-files.js'
import { rootMoves, type RootMoveRow } from './store/root-moves.js'
import { publicShares, shareRows } from './store/shares.js'
import { inLane } from './task-lane.js'
import { stopTaskSandbox } from './task-sandbox.js'

/** One check of a moved agent: what it looked at and what it found wrong, if anything. */
export interface VerifyCheck {
  check: string
  problem: string | null
}

/** Whether a no-op runs in the agent's sandbox: null when it does or the agent runs without one. */
export type SandboxProbe = (task: Task) => Promise<string | null>

const GIT_TIMEOUT_MS = 30_000
const PROBE_TIMEOUT_MS = 60_000

const lstat = (target: string) => fs.lstatSync(target, { throwIfNoEntry: false })

const check = (name: string, problem: string | null): VerifyCheck => ({ check: name, problem })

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
      if (kind !== entry.kind && !(entry.kind === 'other' && kind === 'file')) {
        return check(name, `${now} is ${kind}, was ${entry.kind}`)
      }
      const shrunk = entry.path.endsWith('.jsonl') && stat !== undefined && stat.size < entry.bytes
      return check(name, shrunk ? `${now} is smaller than before` : null)
    }),
  )
}

/** Git works in each clone at its new path, finds every worktree, and stands where it stood. */
async function gitChecks(manifest: Manifest, row: RootMoveRow): Promise<VerifyCheck[]> {
  const work = row.record?.work
  if (work === null || work === undefined) {
    return []
  }
  const checks: VerifyCheck[] = []
  for (const checkout of manifest.checkouts) {
    const dir = rewritten(checkout.path, [work])
    const mount = { write: false, folders: [work.to] }
    const problem = await (async () => {
      await agentGitAcross(GIT_TIMEOUT_MS, dir, mount, 'status', '--porcelain')
      const listing = await agentGitAcross(GIT_TIMEOUT_MS, dir, mount, 'worktree', 'list', '--porcelain')
      const head = await agentGitAcross(GIT_TIMEOUT_MS, dir, mount, 'rev-parse', 'HEAD')
      if (listing.includes('prunable')) {
        return 'git lost a worktree'
      }
      return head === checkout.git?.head ? null : `HEAD is ${head}, was ${checkout.git?.head ?? 'unknown'}`
    })().catch((e: unknown) => errorText(e))
    checks.push(check(`git in ${dir}`, problem))
  }
  return checks
}

/** Each open share still reads its file at the path it records and has its page to serve. */
async function shareChecks(task: Task): Promise<VerifyCheck[]> {
  const shares = (await shareRows.list()).filter((share) => share.task_id === task.id && share.revoked_at === null)
  const files = await fileContext(task.id)
  const checks: VerifyCheck[] = []
  for (const share of shares) {
    const problem = await (async () => {
      const snapshot = takeSnapshot(files, share.root, share.path)
      if (snapshot.real !== share.real_path) {
        return `it now reads ${snapshot.real}, recorded ${share.real_path}`
      }
      return (await publicShares.page(share.id)) === undefined ? 'it has no page to serve' : null
    })().catch((e: unknown) => errorText(e))
    checks.push(check(`share of ${share.path}`, problem))
  }
  return checks
}

/** Builds the agent's sandbox as its next turn would and runs `true` in it; stops it after. */
const probeSandbox: SandboxProbe = async (task) => {
  const sandbox = await sandboxFor(task)
  if (sandbox === null) {
    return null
  }
  try {
    const child = sandbox.spawn('true', [], { stdin: 'ignore' })
    const code = await new Promise<number | null>((resolve, reject) => {
      const timer = setTimeout(() => {
        child.kill('SIGKILL')
        reject(new Error('the no-op did not end within a minute'))
      }, PROBE_TIMEOUT_MS)
      child.once('error', reject)
      child.once('exit', (exit) => {
        clearTimeout(timer)
        resolve(exit)
      })
    })
    return code === 0 ? null : `the no-op exited with ${String(code)}`
  } finally {
    await stopTaskSandbox(task.id)
  }
}

async function verifyNow(taskId: string, probe: SandboxProbe): Promise<VerifyCheck[]> {
  const task = await tasks.get(taskId)
  const row = await rootMoves.get(taskId)
  if (task === undefined || row?.state !== 'moved' || task.root === null) {
    return [check('the move', 'the agent has no move recorded')]
  }
  const manifest = loadManifest(taskId)
  const checks = [
    check('the root', rootEntriesProblem(task)),
    ...linkChecks(row),
    ...(manifest === null ? [check('the manifest', 'no manifest was written before the move')] : []),
    ...(manifest === null ? [] : manifestChecks(manifest)),
    ...(manifest === null ? [] : await gitChecks(manifest, row)),
    ...(await shareChecks(task)),
    check('the sandbox', await probe(task).catch((e: unknown) => errorText(e))),
  ]
  const failed = checks.filter((each) => each.problem !== null)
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
 * (transcripts no smaller), git works in each clone and stands where it stood, each share reads
 * its file, and a no-op runs in its sandbox.
 */
export async function verifyRootMove(taskId: string, probe: SandboxProbe = probeSandbox): Promise<VerifyCheck[]> {
  return inLane(taskId, async () => verifyNow(taskId, probe))
}
