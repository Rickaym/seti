import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { newAgentRoot } from './agent-paths.js'
import { AGENTS_ROOT, CLAUDE_HOME, SCRATCH_ROOT, SETI_HOME, WORKTREE_ROOT } from './config.js'
import { sql, tasks } from './db.js'
import { moveIdleAgents } from './dreams/root-moves.js'
import { planRootMove, previewRootMove } from './root-move-plan.js'
import { moveIntoRoot } from './root-move.js'
import { projectSlug } from './sandbox-mounts.js'
import { setSharing } from './shares.js'
import { auditEvents } from './store/audit.js'
import { ageAll, listing, oldAgent, quiet, reload, write } from './test-old-agent.js'
import { workspaceDir } from './workspace/dir.js'

beforeAll(async () => {
  await setSharing(true)
})

afterEach(() => {
  vi.restoreAllMocks()
})

/** An idle agent working in a folder Seti did not make, with a workspace and nothing else. */
async function givenFolderAgent(cwd: string): Promise<string> {
  const id = randomUUID()
  write(path.join(cwd, 'main.py'), 'print("mine")\n')
  write(path.join(workspaceDir(id), 'notes.md'), '# Notes\n')
  write(path.join(CLAUDE_HOME, 'projects', projectSlug(cwd), 'session.jsonl'), '{}\n')
  fs.mkdirSync(AGENTS_ROOT, { recursive: true })
  await tasks.insert({ id, title: 'Given folder', repo_id: null, cwd, worktree: false, pr_urls: [] })
  await ageAll()
  await quiet(id)
  return id
}

/** Runs a process until the test stops it by its PID, `args` naming what it holds. */
async function holding(options: { cwd?: string; args?: string[] }) {
  const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)', ...(options.args ?? [])], {
    cwd: options.cwd,
    stdio: 'ignore',
  })
  await new Promise((resolve) => child.once('spawn', resolve))
  return child
}

const refusedWith = async (taskId: string, reason: RegExp | string) => {
  const before = await listing()
  const outcome = await moveIntoRoot(taskId)
  expect(outcome.moved ? '' : outcome.reason).toMatch(reason)
  expect(await listing()).toEqual(before)
  expect((await reload(taskId)).root).toBeNull()
}

describe('agents a move is not proven for, left to stay by the sweep, move-all and a move by id', () => {
  const owns = (cwd: string) =>
    `it works in ${cwd}, a folder of yours; set its working directory to a folder of its own first`

  it("skips an agent working in the user's folder, or in Seti's worktree folder without a worktree", async () => {
    const users = fs.mkdtempSync(path.join(path.dirname(SETI_HOME), 'users-repo-'))
    const given = await givenFolderAgent(users)
    expect((await planRootMove(await reload(given))).refusal).toEqual({ reason: owns(users), lasting: true })
    const before = await listing()
    expect(await moveIntoRoot(given, { operator: true })).toMatchObject({ moved: false, reason: owns(users) })
    expect(await listing()).toEqual(before)
    const plain = path.join(WORKTREE_ROOT, `widget-${randomUUID().slice(0, 8)}`)
    const worktree = await givenFolderAgent(plain)
    expect((await planRootMove(await reload(worktree))).refusal?.reason).toBe(
      `${plain} is not a git worktree its repository records`,
    )
  })

  it('skips a Codex agent and one with Docker on; the nightly sweep leaves an unsandboxed one to the user', async () => {
    await sql`UPDATE task SET archived_at = ${new Date().toISOString()} WHERE archived_at IS NULL`
    const codex = await oldAgent('On codex')
    await sql`UPDATE task SET runtime = 'codex' WHERE id = ${codex.task.id}`
    const loose = await oldAgent('Unsandboxed')
    await sql`UPDATE task SET sandbox = 0 WHERE id = ${loose.task.id}`
    const docker = await oldAgent('With docker')
    await sql`UPDATE task SET docker = TRUE WHERE id = ${docker.task.id}`
    const reasons = await Promise.all(
      [codex, loose, docker].map(async (agent) => (await planRootMove(await reload(agent.task.id))).refusal),
    )
    expect(reasons).toEqual([
      { reason: 'it runs on codex, whose session Seti does not check after a move', lasting: true },
      null,
      { reason: 'Docker is on, and its containers name the old paths', lasting: true },
    ])
    expect(await moveIdleAgents({ deadline: Date.now() + 60_000 })).toEqual([])
    for (const agent of [codex, loose, docker]) {
      expect((await reload(agent.task.id)).root).toBeNull()
    }
  })
})

describe('agents that stay where they are, with the reason listed', () => {
  it('skips folders on another mount than the agents root', async () => {
    const agent = await oldAgent('Other disk')
    const mounts = [
      { id: '1', at: '/' },
      { id: '2', at: SCRATCH_ROOT },
    ]
    expect(await planRootMove(agent.task, Date.now(), mounts)).toEqual({
      plan: null,
      refusal: { reason: `${agent.work} is on another filesystem than ${AGENTS_ROOT}`, lasting: true },
    })
    expect((await planRootMove(agent.task, Date.now(), [{ id: '1', at: '/' }])).refusal).toBeNull()
  })

  it('skips an agent whose working folder is missing, a symlink or not its user', async () => {
    const missing = await oldAgent('Missing work')
    fs.renameSync(missing.work, `${missing.work}.aside`)
    expect(await previewRootMove(missing.task)).toEqual({
      state: 'skipped',
      reason: `${missing.work} is missing`,
      steps: [],
      cwd: null,
    })
    fs.symlinkSync(`${missing.work}.aside`, missing.work)
    expect((await planRootMove(missing.task)).refusal?.reason).toBe(`${missing.work} is a symlink`)
    const foreign = await oldAgent('Foreign work')
    vi.spyOn(process, 'getuid').mockReturnValue(4242)
    expect((await planRootMove(foreign.task)).refusal).toEqual({
      reason: `${foreign.work} belongs to another user`,
      lasting: true,
    })
  })

  it('skips an agent whose root or new project folder exists already', async () => {
    const rooted = await oldAgent('Root taken')
    fs.mkdirSync(newAgentRoot(rooted.task.id))
    expect((await planRootMove(rooted.task)).refusal?.reason).toBe(`${newAgentRoot(rooted.task.id)} already exists`)
    const slugged = await oldAgent('Slug taken')
    const next = path.join(newAgentRoot(slugged.task.id), 'rw', 'work', 'widget')
    const taken = path.join(CLAUDE_HOME, 'projects', projectSlug(next))
    fs.mkdirSync(taken, { recursive: true })
    expect((await planRootMove(slugged.task)).refusal?.reason).toBe(`${taken} already exists`)
    await refusedWith(slugged.task.id, `${taken} already exists`)
  })

  it('skips an agent whose folder another agent works in, listing which', async () => {
    const owner = await oldAgent('Shared owner')
    const child = await oldAgent('Child')
    await sql`UPDATE task SET cwd = ${path.join(owner.work, 'notes')} WHERE id = ${child.task.id}`
    await refusedWith(owner.task.id, `agent "Child" uses ${path.join(owner.work, 'notes')}`)
  })

  it('skips an archived agent and one whose sandbox shows the home folders', async () => {
    const archived = await oldAgent('Archived')
    await sql`UPDATE task SET archived_at = ${new Date().toISOString()} WHERE id = ${archived.task.id}`
    expect((await planRootMove(await reload(archived.task.id))).refusal?.reason).toBe('it is archived')
    const wide = await oldAgent('Home access')
    await sql`UPDATE task SET home_access = TRUE WHERE id = ${wide.task.id}`
    expect((await planRootMove(await reload(wide.task.id))).refusal).toEqual({
      reason: 'its sandbox shows your home folders, which a root does not hold; turn Home folders off in its access',
      lasting: true,
    })
  })
})

describe('agents that wait for a later night', () => {
  it('waits while the agent was active in the last day, as Storage shows', async () => {
    const agent = await oldAgent('Active')
    await sql`UPDATE task SET updated_at = ${new Date().toISOString()} WHERE id = ${agent.task.id}`
    const task = await reload(agent.task.id)
    expect(await previewRootMove(task)).toMatchObject({ state: 'waiting', reason: 'it was active in the last day' })
    await refusedWith(agent.task.id, 'it was active in the last day')
    expect((await auditEvents.latest('task.root_move_refused'))?.detail).toEqual({
      reason: 'it was active in the last day',
      lasting: false,
    })
  })

  it('waits while it runs a turn', async () => {
    const agent = await oldAgent('Running')
    await sql`UPDATE task SET status = 'running' WHERE id = ${agent.task.id}`
    await refusedWith(agent.task.id, 'it is running a turn')
  })

  it('waits while a process works in its folders or names them, as a sandbox does', async () => {
    const agent = await oldAgent('Busy')
    const inside = await holding({ cwd: agent.clone })
    try {
      await refusedWith(agent.task.id, `process ${String(inside.pid)} works in`)
    } finally {
      inside.kill()
    }
    const sandbox = await holding({ args: [path.join(agent.sandbox, 'home')] })
    try {
      await refusedWith(agent.task.id, `process ${String(sandbox.pid)} names ${path.join(agent.sandbox, 'home')}`)
    } finally {
      sandbox.kill()
    }
  })

  it('waits while anything in its folders changed in the last day', async () => {
    const agent = await oldAgent('Changed')
    write(path.join(agent.work, 'fresh.txt'), 'new\n')
    await refusedWith(agent.task.id, `${agent.work} changed in the last day`)
  })
})
