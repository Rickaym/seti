import fs from 'node:fs'
import path from 'node:path'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { movedWorktreeRefusal } from './archive-worktrees.js'
import { archiveTask } from './archive.js'
import { sql } from './db.js'
import { sandboxDirOf } from './owned-dirs.js'
import { planRootMove } from './root-move-plan.js'
import { undoRootMove } from './root-move-undo.js'
import { moveIntoRoot } from './root-move.js'
import { setSharing } from './shares.js'
import { rootMoves } from './store/root-moves.js'
import { nestedAgent, worktreeAgent, type WorktreeAgent } from './test-agent-shapes.js'
import { git, oldAgent, reload, write } from './test-old-agent.js'

beforeAll(async () => {
  await setSharing(true)
})

afterEach(() => {
  vi.restoreAllMocks()
})

/** A file of the user's beside the test repositories, which no write of Seti's may reach. */
function decoy(agent: { task: { id: string } }, near: string): string {
  const file = path.join(path.dirname(near), `decoy-${agent.task.id.slice(0, 8)}`)
  fs.writeFileSync(file, 'the user file\n')
  return file
}

/** Where a worktree agent's worktree lies once moved. */
async function movedWorktree(agent: WorktreeAgent): Promise<string> {
  expect(await moveIntoRoot(agent.task.id, { operator: true })).toMatchObject({ moved: true })
  return (await reload(agent.task.id)).cwd
}

const worktreeRows = async (taskId: string) =>
  (await sql<{ dir: string }[]>`SELECT dir FROM task_worktree WHERE task_id = ${taskId}`).map((row) => row.dir)

describe('git pointer files an agent could replace with a link', () => {
  it('never writes through a link planted at the repository record while the move runs', async () => {
    const agent = await worktreeAgent('Record swapped mid-move')
    const user = decoy(agent, agent.main)
    const note = rootMoves.notePointers.bind(rootMoves)
    vi.spyOn(rootMoves, 'notePointers').mockImplementation(async (taskId, pointers) => {
      fs.rmSync(agent.record)
      fs.symlinkSync(user, agent.record)
      await note(taskId, pointers)
    })
    const outcome = await moveIntoRoot(agent.task.id, { operator: true })
    expect(fs.readFileSync(user, 'utf8')).toBe('the user file\n')
    expect(outcome.moved).toBe(false)
  }, 120_000)

  it('refuses an undo through a .git link the agent left in its worktree, writing nothing', async () => {
    const agent = await worktreeAgent('Dot git swapped')
    const moved = await movedWorktree(agent)
    const user = decoy(agent, agent.main)
    fs.rmSync(path.join(moved, '.git'))
    fs.symlinkSync(user, path.join(moved, '.git'))
    expect(await undoRootMove(agent.task.id)).toMatchObject({ undone: false })
    expect(fs.readFileSync(user, 'utf8')).toBe('the user file\n')
    expect((await reload(agent.task.id)).cwd).toBe(moved)
  }, 120_000)

  it('refuses an undo whose rename back would follow a link the agent left for its work folder', async () => {
    const agent = await oldAgent('Work swapped')
    expect(await moveIntoRoot(agent.task.id, { operator: true })).toMatchObject({ moved: true })
    const root = (await reload(agent.task.id)).root ?? ''
    const elsewhere = fs.mkdtempSync(path.join(path.dirname(agent.work), 'elsewhere-'))
    fs.renameSync(path.join(root, 'rw', 'work'), path.join(root, 'rw', 'home', 'real-work'))
    fs.symlinkSync(elsewhere, path.join(root, 'rw', 'work'))
    const outcome = await undoRootMove(agent.task.id)
    expect(outcome).toMatchObject({ undone: false })
    expect(outcome.undone ? '' : outcome.reason).toContain('is a link')
    expect(fs.readlinkSync(agent.work)).toBe(path.join(root, 'rw', 'work'))
    expect(fs.lstatSync(elsewhere).isDirectory()).toBe(true)
  })
})

describe('undo after the agent ran a turn in its new folders', () => {
  it('carries what an unsandboxed turn wrote to rw/tmp and rw/home back, never refusing', async () => {
    const agent = await nestedAgent('Turn after move', { sandbox: false })
    expect(await moveIntoRoot(agent.task.id, { operator: true })).toMatchObject({ moved: true })
    const root = (await reload(agent.task.id)).root ?? ''
    write(path.join(root, 'rw', 'tmp', 'claude-1000', 'cwd'), '/x\n')
    write(path.join(root, 'rw', 'home', '.cache', 'tool', 'state'), 'kept\n')
    expect(await undoRootMove(agent.task.id)).toMatchObject({ undone: true })
    const sandbox = sandboxDirOf(agent.task.id)
    expect(fs.readFileSync(path.join(sandbox, 'tmp', 'claude-1000', 'cwd'), 'utf8')).toBe('/x\n')
    expect(fs.readFileSync(path.join(sandbox, 'home', '.cache', 'tool', 'state'), 'utf8')).toBe('kept\n')
    expect(fs.existsSync(root)).toBe(false)
    expect((await reload(agent.task.id)).cwd).toBe(agent.cwd)
  })
})

describe('worktrees a rename would break', () => {
  it('refuses a worktree with a submodule, before any change', async () => {
    const agent = await worktreeAgent('Submodule')
    const lib = path.join(path.dirname(agent.main), `lib-${agent.task.id.slice(0, 8)}`)
    git(path.dirname(lib), 'init', '-q', '--initial-branch=main', lib)
    write(path.join(lib, 'lib.txt'), 'lib\n')
    git(lib, 'add', '.')
    git(lib, 'commit', '-q', '-m', 'lib')
    git(agent.worktree, '-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', lib, 'lib')
    const { plan, refusal } = await planRootMove(await reload(agent.task.id))
    expect(plan).toBeNull()
    expect(refusal?.reason).toContain('has submodules')
  })

  it('refuses a worktree whose .git file names its git folder by a relative path', async () => {
    const agent = await worktreeAgent('Relative pointer')
    const dotGit = path.join(agent.worktree, '.git')
    const admin = fs
      .readFileSync(dotGit, 'utf8')
      .trim()
      .replace(/^gitdir: /, '')
    fs.writeFileSync(dotGit, `gitdir: ${path.relative(agent.worktree, admin)}\n`)
    const { refusal } = await planRootMove(await reload(agent.task.id))
    expect(refusal?.reason).toContain('relative path')
  })
})

describe("Seti's record of a moved worktree", () => {
  it('rewrites the task_worktree row with the move, and undo puts it back', async () => {
    const agent = await worktreeAgent('Worktree row')
    expect(await worktreeRows(agent.task.id)).toEqual([agent.worktree])
    const moved = await movedWorktree(agent)
    expect(await worktreeRows(agent.task.id)).toEqual([moved])
    expect((await rootMoves.get(agent.task.id))?.record?.worktrees).toEqual([{ from: agent.worktree, to: moved }])
    expect(await undoRootMove(agent.task.id)).toMatchObject({ undone: true })
    expect(await worktreeRows(agent.task.id)).toEqual([agent.worktree])
  }, 120_000)
})

describe('archiving a moved worktree agent', () => {
  it('refuses while its worktree has commits on no branch and no remote, and allows it on a branch', async () => {
    const agent = await worktreeAgent('Archive detached')
    const moved = await movedWorktree(agent)
    expect(await movedWorktreeRefusal(await reload(agent.task.id))).toBeNull()
    git(moved, 'checkout', '-q', '--detach')
    write(path.join(moved, 'work.md'), 'unpushed\n')
    git(moved, 'add', 'work.md')
    git(moved, 'commit', '-q', '-m', 'unpushed work')
    await expect(archiveTask(agent.task.id, { actor: 'user', removeWorktree: true })).rejects.toThrow(
      'has commits on no branch and no remote',
    )
    expect((await reload(agent.task.id)).archived_at).toBeNull()
    expect(fs.readFileSync(path.join(moved, 'work.md'), 'utf8')).toBe('unpushed\n')
  }, 120_000)
})
