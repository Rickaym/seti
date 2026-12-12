import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { CLAUDE_HOME } from './config.js'
import { sql } from './db.js'
import { operatorChecks } from './root-move-operator.js'
import { planRootMove, previewRootMove } from './root-move-plan.js'
import { homeFoldersShown } from './root-move-report.js'
import { rootMovePreface } from './root-move-turn.js'
import { undoRootMove } from './root-move-undo.js'
import { verifyRootMove } from './root-move-verify.js'
import { moveIntoRoot } from './root-move.js'
import { sdkClaude } from './runtimes/claude/bin.js'
import { projectSlug } from './sandbox-mounts.js'
import { setSharing } from './shares.js'
import { taskLocation } from './store/task-location.js'
import { dropTaskHomeAccess } from './tasks.js'
import { dockerOn, nestedAgent, session, worktreeAgent } from './test-agent-shapes.js'
import { oldAgent, reload } from './test-old-agent.js'

const projects = path.join(CLAUDE_HOME, 'projects')

beforeAll(async () => {
  await setSharing(true)
})

describe('an agent working in a subfolder of the folder Seti made', () => {
  it('moves the folder to rw/work, keeps the subfolder as its cwd and carries both session folders', async () => {
    const agent = await nestedAgent('Nested service')
    const { plan, refusal } = await planRootMove(agent.task)
    expect(refusal).toBeNull()
    expect(plan?.shape).toBe('folder')
    expect(await moveIntoRoot(agent.task.id, { operator: true })).toMatchObject({ moved: true })
    const task = await reload(agent.task.id)
    const work = path.join(task.root ?? '', 'rw', 'work')
    expect(task.cwd).toBe(path.join(work, 'service'))
    expect(task.read_dirs).toEqual([work])
    expect(fs.readFileSync(path.join(work, 'plan.md'), 'utf8')).toBe('# Plan\n')
    for (const [dir, old] of [
      [task.cwd, agent.cwd],
      [work, agent.work],
    ] as const) {
      expect(fs.readdirSync(path.join(projects, projectSlug(dir))).length, dir).toBe(1)
      expect(fs.existsSync(path.join(projects, projectSlug(old))), old).toBe(false)
    }
    expect(await undoRootMove(agent.task.id)).toMatchObject({ undone: true })
    expect((await reload(agent.task.id)).cwd).toBe(agent.cwd)
    expect(fs.existsSync(path.join(projects, projectSlug(agent.cwd), `${agent.sessionId}.jsonl`))).toBe(true)
  })
})

describe('an agent outside the sandbox', () => {
  it('moves its working folder and files, gets an empty home and /tmp, and keeps the real home', async () => {
    const agent = await nestedAgent('Unsandboxed', { sandbox: false })
    const { plan, refusal } = await planRootMove(agent.task)
    expect(refusal).toBeNull()
    expect(plan?.sandboxed).toBe(false)
    expect(await previewRootMove(agent.task)).toMatchObject({
      state: 'skipped',
      reason: `its kind (nested cwd + unsandboxed) moves only when you run seti roots move ${agent.task.id}`,
    })
    expect(await moveIntoRoot(agent.task.id, { operator: true })).toMatchObject({ moved: true })
    const task = await reload(agent.task.id)
    const root = task.root ?? ''
    expect(task.cwd).toBe(path.join(root, 'rw', 'work', 'service'))
    expect(fs.readdirSync(path.join(root, 'rw', 'home'))).toEqual([])
    expect(fs.readdirSync(path.join(root, 'rw', 'tmp'))).toEqual([])
    expect(fs.readFileSync(path.join(root, 'files', 'report.md'), 'utf8')).toContain('All good')
    expect(fs.existsSync(path.join(projects, projectSlug(task.cwd), `${agent.sessionId}.jsonl`))).toBe(true)
    expect((await rootMovePreface(task.id))?.text).toContain('your home is unchanged')
  })

  it('verifies by starting the runtime on the host as its turns do, with no sandbox', async () => {
    const agent = await worktreeAgent('Unsandboxed worktree', { sandbox: false })
    expect(await moveIntoRoot(agent.task.id, { operator: true })).toMatchObject({ moved: true })
    const checks = await verifyRootMove(agent.task.id)
    expect(checks.filter((each) => each.problem !== null)).toEqual([])
    const names = checks.map((each) => each.check)
    expect(names.some((name) => name.endsWith(' starts on the host'))).toBe(sdkClaude() !== null)
    expect(names).toContainEqual('a no-op runs as an unsandboxed turn')
    expect(names).toContainEqual(`cd to the old working folder ${agent.worktree}`)
    expect(names.some((name) => name.startsWith('its /tmp is '))).toBe(true)
    expect(names.some((name) => name.includes('in the sandbox'))).toBe(false)
  }, 120_000)
})

describe('an agent whose sandbox shows the home folders', () => {
  it('is refused with what it would lose until the user turns home access off, then moves', async () => {
    const agent = await oldAgent('Home access')
    await sql`UPDATE task SET home_access = TRUE WHERE id = ${agent.task.id}`
    const [check] = await operatorChecks(agent.task.id)
    expect(check?.state).toBe('skipped')
    expect(check?.reason).toContain('its sandbox shows your home folders')
    expect(Array.isArray(check?.home_folders)).toBe(true)
    await dropTaskHomeAccess(await reload(agent.task.id))
    const [after] = await operatorChecks(agent.task.id)
    expect(after).toMatchObject({ state: 'ready', home_folders: [] })
    expect(await moveIntoRoot(agent.task.id, { operator: true })).toMatchObject({ moved: true })
  })

  it('lists the top-level home folders a sandbox with home access shows', async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'seti-home-'))
    for (const name of ['code', 'notes', '.config', 'private', 'data']) {
      fs.mkdirSync(path.join(home, name))
    }
    fs.writeFileSync(path.join(home, 'todo.txt'), 'x')
    const own = { setiHome: path.join(home, 'data', '.seti'), claudeHome: path.join(home, '.claude') }
    expect(await homeFoldersShown(home, [path.join(home, 'private')], own)).toEqual([
      path.join(home, 'code'),
      path.join(home, 'notes'),
    ])
  })
})

describe('the dry run with detail', () => {
  it('names folders recent sessions worked in outside its own, and extra folders it keeps', async () => {
    const agent = await nestedAgent('Detail')
    const elsewhere = path.join(os.tmpdir(), `elsewhere-${agent.task.id.slice(0, 8)}`)
    session(agent.cwd, agent.sessionId, agent.cwd, elsewhere)
    const kept = path.join(os.tmpdir(), `kept-${agent.task.id.slice(0, 8)}`)
    fs.mkdirSync(kept, { recursive: true })
    await taskLocation.addDir(agent.task.id, kept, false)
    const [summary] = await operatorChecks(agent.task.id, false)
    expect(summary?.outside_paths).toBeNull()
    const [check] = await operatorChecks(agent.task.id, true)
    expect(check).toMatchObject({ state: 'ready', shape: 'folder', kept_folders: [kept], outside_paths: [elsewhere] })
  })
})

describe('agents that stay where they are', () => {
  it('gives an agent with Docker on a kind of its own, which only the user moves', async () => {
    for (const sandbox of [true, false]) {
      const agent = await worktreeAgent(`Docker ${String(sandbox)}`, { sandbox })
      await dockerOn(agent.task.id)
      const { plan } = await planRootMove(await reload(agent.task.id))
      const kind = sandbox ? 'linked worktree + own Docker' : 'linked worktree + unsandboxed + own Docker'
      expect(plan).toMatchObject({ kind, docker: { items: [] } })
      expect(await previewRootMove(await reload(agent.task.id))).toMatchObject({ state: 'skipped' })
    }
  })

  it('refuses an agent working in a folder of the user', async () => {
    const agent = await oldAgent('User folder')
    const theirs = fs.mkdtempSync(path.join(os.tmpdir(), 'theirs-'))
    await sql`UPDATE task SET cwd = ${theirs} WHERE id = ${agent.task.id}`
    await sql`DELETE FROM task_dir WHERE task_id = ${agent.task.id}`
    const { refusal } = await planRootMove(await reload(agent.task.id))
    expect(refusal?.reason).toContain('a folder of yours')
  })
})
