import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { findBinary } from './binaries.js'
import { CLAUDE_HOME, WORKTREE_ROOT } from './config.js'
import { movedFromOf } from './root-move-links.js'
import { planRootMove } from './root-move-plan.js'
import { recoverRootMoves } from './root-move-recover.js'
import { undoRootMove } from './root-move-undo.js'
import { verifyRootMove } from './root-move-verify.js'
import { moveIntoRoot } from './root-move.js'
import { projectSlug } from './sandbox-mounts.js'
import { setSharing } from './shares.js'
import { rootMoves } from './store/root-moves.js'
import { removeTaskSandbox } from './task-sandbox.js'
import { worktreeAgent, type WorktreeAgent } from './test-agent-shapes.js'
import { git, listing, reload } from './test-old-agent.js'

const projects = path.join(CLAUDE_HOME, 'projects')

const bwrap = (() => {
  try {
    execFileSync(findBinary('bwrap'), ['--unshare-user', '--unshare-net', '--ro-bind', '/', '/', 'true'])
    return true
  } catch {
    return false
  }
})()

beforeAll(async () => {
  await setSharing(true)
})

/** Everything a worktree move could change: Seti's folders, the worktree folder, git's records. */
async function stateOf(agent: WorktreeAgent) {
  const admin = path.dirname(agent.record)
  return {
    files: await listing(),
    worktrees: fs.readdirSync(WORKTREE_ROOT).toSorted((a, b) => a.localeCompare(b, 'en')),
    record: fs.readFileSync(agent.record, 'utf8'),
    admin: fs.readdirSync(admin).toSorted((a, b) => a.localeCompare(b, 'en')),
    dotGit: fs.readFileSync(path.join(agent.worktree, '.git'), 'utf8'),
    task: await reload(agent.task.id),
    row: await rootMoves.get(agent.task.id),
  }
}

describe('moving an agent that works in a worktree Seti made', () => {
  let agent: WorktreeAgent
  let moved: string

  beforeAll(async () => {
    agent = await worktreeAgent('Worktree ticket')
    const { plan, refusal } = await planRootMove(agent.task)
    expect(refusal).toBeNull()
    expect(plan?.shape).toBe('worktree')
    moved = path.join(plan?.root ?? '', 'rw', 'work', path.basename(agent.worktree))
    expect(await moveIntoRoot(agent.task.id, { operator: true })).toMatchObject({ moved: true })
  })

  it('renames the worktree into rw/work and keeps the working directory inside it', async () => {
    const task = await reload(agent.task.id)
    expect(task.cwd).toBe(moved)
    expect(fs.readFileSync(path.join(moved, 'notes.md'), 'utf8')).toBe('# Notes\n')
    expect(fs.readlinkSync(agent.worktree)).toBe(moved)
    expect(fs.lstatSync(path.dirname(moved)).isDirectory()).toBe(true)
  })

  it("points the repository's record at the new place, and git works there", () => {
    expect(fs.readFileSync(agent.record, 'utf8').trim()).toBe(path.join(moved, '.git'))
    expect(git(moved, 'status', '--porcelain')).toBe('?? notes.md')
    expect(git(moved, 'rev-parse', '--abbrev-ref', 'HEAD')).toMatch(/^ticket-/)
    const listed = git(agent.main, 'worktree', 'list', '--porcelain')
    expect(listed).toContain(`worktree ${moved}`)
    expect(listed).not.toContain(`worktree ${agent.worktree}`)
    expect(listed).not.toContain('prunable')
  })

  it('carries the session folder to the slug of the new working directory', async () => {
    const file = path.join(projects, projectSlug(moved), `${agent.sessionId}.jsonl`)
    expect(fs.existsSync(file)).toBe(true)
    expect(fs.existsSync(path.join(projects, projectSlug(agent.worktree)))).toBe(false)
    expect(await movedFromOf(await reload(agent.task.id))).toMatchObject({
      work: agent.worktree,
      workTo: moved,
      worktree: { dir: moved, common: path.join(agent.main, '.git') },
    })
  })

  it('passes verify, with git and the session checked in its own sandbox', async () => {
    const checks = await verifyRootMove(agent.task.id)
    const failed = checks.filter((each) => each.problem !== null)
    expect(failed).toEqual([])
    expect(checks.map((each) => each.check)).toContainEqual(`git in ${moved}`)
    if (bwrap) {
      expect(checks.map((each) => each.check)).toContainEqual(`git works in the moved worktree ${moved}`)
    }
    await removeTaskSandbox(agent.task.id)
  }, 120_000)
})

describe('taking a worktree move back', () => {
  it('restores the worktree, its records and the session, and git works at the old path', async () => {
    const agent = await worktreeAgent('Worktree undo')
    const before = await stateOf(agent)
    expect(await moveIntoRoot(agent.task.id, { operator: true })).toMatchObject({ moved: true })
    expect(await undoRootMove(agent.task.id)).toMatchObject({ undone: true })
    const after = await stateOf(agent)
    expect({ ...after, row: null, task: { ...after.task, updated_at: '' } }).toEqual({
      ...before,
      row: null,
      task: { ...before.task, updated_at: '' },
    })
    expect(after.row?.state).toBe('undone')
    expect(git(agent.worktree, 'status', '--porcelain')).toBe('?? notes.md')
    expect(git(agent.main, 'worktree', 'list', '--porcelain')).toContain(`worktree ${agent.worktree}`)
    expect(fs.existsSync(path.join(projects, projectSlug(agent.worktree), `${agent.sessionId}.jsonl`))).toBe(true)
  }, 120_000)
})

describe('a worktree move that fails halfway', () => {
  it('leaves the worktree and its records as they were, whichever change fails', async () => {
    const agent = await worktreeAgent('Worktree fails')
    const { plan } = await planRootMove(agent.task)
    const changes = (plan?.steps.length ?? 0) + 2
    for (let at = 0; at < changes; at += 1) {
      const before = await stateOf(agent)
      const fail = (index: number) => {
        if (index === at) {
          throw new Error(`a failure at change ${String(at)}`)
        }
      }
      const outcome = await moveIntoRoot(agent.task.id, { operator: true, before: fail })
      expect(outcome, `change ${String(at)}`).toMatchObject({ moved: false, lasting: false })
      expect(await stateOf(agent), `change ${String(at)}`).toEqual(before)
    }
    expect(git(agent.worktree, 'status', '--porcelain')).toBe('?? notes.md')
  }, 300_000)

  it('is taken back at start-up from its record when a stop cut it off, whichever change it stopped before', async () => {
    const first = await worktreeAgent('Worktree cut 0')
    const changes = ((await planRootMove(first.task)).plan?.steps.length ?? 0) + 2
    for (let at = 0; at < changes; at += 1) {
      const agent = at === 0 ? first : await worktreeAgent(`Worktree cut ${String(at)}`)
      const before = await stateOf(agent)
      await new Promise<void>((reached) => {
        void moveIntoRoot(agent.task.id, {
          operator: true,
          before: async (index) => {
            if (index === at) {
              reached()
              await new Promise(() => undefined)
            }
          },
        })
      })
      expect(await recoverRootMoves(), `change ${String(at)}`).toContain(agent.task.id)
      const after = await stateOf(agent)
      expect({ ...after, row: null }, `change ${String(at)}`).toEqual({ ...before, row: null })
      expect(after.row?.state).toBe('undone')
      expect(git(agent.worktree, 'status', '--porcelain')).toBe('?? notes.md')
    }
  }, 300_000)

  it('refuses a worktree whose repository record is a link an agent could have planted', async () => {
    const agent = await worktreeAgent('Planted record')
    const decoy = path.join(path.dirname(agent.main), `decoy-${agent.task.id.slice(0, 8)}`)
    fs.writeFileSync(decoy, fs.readFileSync(agent.record))
    fs.rmSync(agent.record)
    fs.symlinkSync(decoy, agent.record)
    const { plan, refusal } = await planRootMove(agent.task)
    expect(plan).toBeNull()
    expect(refusal?.reason).toContain('is not a plain file')
  })
})
