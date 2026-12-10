import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { rootEntriesProblem } from './agent-root.js'
import { CLAUDE_HOME } from './config.js'
import { movesAllowed } from './dreams/root-moves.js'
import { removeRootLinks } from './root-move-links.js'
import { planRootMove, previewRootMove } from './root-move-plan.js'
import { checkMovedTurn, rootMovePreface } from './root-move-turn.js'
import { moveIntoRoot } from './root-move.js'
import { projectSlug } from './sandbox-mounts.js'
import { refreshShare } from './share-follow.js'
import { setSharing, updateShare } from './shares.js'
import { auditEvents } from './store/audit.js'
import { rootMoves } from './store/root-moves.js'
import { publicShares, shareRows } from './store/shares.js'
import { git, oldAgent, reload, SECRET_VALUE, type OldAgent } from './test-old-agent.js'

const projects = path.join(CLAUDE_HOME, 'projects')

beforeAll(async () => {
  await setSharing(true)
})

const realDir = (dir: string) => fs.lstatSync(dir).isDirectory() && !fs.lstatSync(dir).isSymbolicLink()

describe('moving an idle agent of the older layout into a root', () => {
  let agent: OldAgent
  let root: string
  let rw: string

  beforeAll(async () => {
    agent = await oldAgent('Widget fix')
    const preview = await previewRootMove(agent.task)
    expect(preview?.state).toBe('ready')
    const outcome = await moveIntoRoot(agent.task.id)
    expect(outcome).toMatchObject({ moved: true })
    root = (await reload(agent.task.id)).root ?? ''
    rw = path.join(root, 'rw')
    expect(outcome.moved && outcome.plan.steps).toEqual(preview?.steps)
  })

  it('makes the root of real folders and records it with the new working directory', async () => {
    const task = await reload(agent.task.id)
    expect(root).toMatch(new RegExp(`/agents/${agent.task.id}$`))
    for (const dir of [rw, path.join(rw, 'home'), path.join(rw, 'tmp'), path.join(rw, 'work')]) {
      expect(realDir(dir), dir).toBe(true)
    }
    for (const dir of ['files', 'secrets', 'run', 'ssh', 'plugin-data'].map((name) => path.join(root, name))) {
      expect(realDir(dir), dir).toBe(true)
    }
    expect(fs.statSync(root).mode & 0o777).toBe(0o700)
    expect(rootEntriesProblem(task)).toBeNull()
    expect(task.cwd).toBe(path.join(rw, 'work', 'widget'))
    expect(task.dirs).toEqual([path.join(rw, 'work')])
    expect(fs.readFileSync(path.join(root, 'secrets', 'GITHUB_TOKEN'), 'utf8')).toBe(SECRET_VALUE)
    expect(fs.existsSync(path.join(root, 'files', 'secrets'))).toBe(false)
    expect(fs.readFileSync(path.join(rw, 'home', '.bashrc'), 'utf8')).toContain('EDITOR')
  })

  it('leaves a symlink at each old path that resolves to the new place', () => {
    expect(fs.readlinkSync(agent.work)).toBe(path.join(rw, 'work'))
    expect(fs.readlinkSync(agent.workspace)).toBe(path.join(root, 'files'))
    expect(fs.readlinkSync(path.join(agent.sandbox, 'home'))).toBe(path.join(rw, 'home'))
    expect(fs.readlinkSync(path.join(agent.sandbox, 'run'))).toBe(path.join(root, 'run'))
    expect(realDir(agent.sandbox)).toBe(true)
    expect(fs.readFileSync(path.join(agent.work, 'notes', 'plan.md'), 'utf8')).toBe('# Plan\n')
    expect(fs.readFileSync(path.join(agent.workspace, 'report.md'), 'utf8')).toContain('All good')
  })

  it('keeps a venv whose script names its interpreter by the old absolute path running', () => {
    const moved = path.join(rw, 'work', 'widget', '.venv', 'bin', 'tool')
    expect(fs.readFileSync(moved, 'utf8')).toContain(agent.work)
    expect(execFileSync(moved).toString()).toContain('venv ok')
  })

  it('points the clone and its worktree at their new paths, and git works in both', () => {
    const clone = path.join(rw, 'work', 'widget')
    const worktree = path.join(rw, 'work', 'widget-fix')
    expect(git(clone, 'status', '--porcelain')).toBe('')
    expect(git(worktree, 'status', '--porcelain')).toBe('')
    const listed = git(clone, 'worktree', 'list', '--porcelain')
    expect(listed).toContain(`worktree ${worktree}`)
    expect(listed).not.toContain('prunable')
    expect(fs.readFileSync(path.join(worktree, '.git'), 'utf8')).toBe(
      `gitdir: ${path.join(clone, '.git', 'worktrees', 'widget-fix')}\n`,
    )
    expect(fs.readFileSync(path.join(clone, '.git', 'worktrees', 'widget-fix', 'gitdir'), 'utf8')).toBe(
      `${path.join(worktree, '.git')}\n`,
    )
    expect(git(worktree, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe('fix')
  })

  it("moves Claude Code's project folders, transcript and memory, to the new cwd slugs", () => {
    const now = path.join(projects, projectSlug(path.join(rw, 'work', 'widget')))
    expect(fs.readFileSync(path.join(now, `${agent.sessionId}.jsonl`), 'utf8')).toContain('hello')
    expect(fs.readFileSync(path.join(now, 'memory', 'MEMORY.md'), 'utf8')).toContain('widget')
    expect(fs.existsSync(path.join(projects, projectSlug(path.join(rw, 'work')), 'memory', 'MEMORY.md'))).toBe(true)
    expect(fs.existsSync(path.join(projects, projectSlug(agent.clone)))).toBe(false)
    expect(fs.existsSync(path.join(projects, projectSlug(agent.work)))).toBe(false)
  })

  it('rewrites the shares so they keep following and updating their files', async () => {
    const shares = (await shareRows.list()).filter((share) => share.task_id === agent.task.id)
    expect(new Set(shares.map((share) => share.real_path))).toEqual(
      new Set([path.join(root, 'files', 'report.md'), path.join(rw, 'work', 'widget', 'README.md')]),
    )
    for (const share of shares) {
      expect((await publicShares.content(share.id))?.toString()).toMatch(/^# /)
      const refreshed = await refreshShare(share.id)
      expect(refreshed, `${share.root} ${share.path}: ${(await shareRows.get(share.id))?.held_reason ?? ''}`).toBe(
        'unchanged',
      )
      expect((await updateShare(share.id, false)).version).toBe(2)
    }
  })

  it('audits the move with paths and never the contents', async () => {
    const event = await auditEvents.latest('task.root_moved')
    expect(event).toMatchObject({ subject_id: agent.task.id, detail: { root, previous_cwd: agent.clone } })
    expect(JSON.stringify(event)).not.toContain(SECRET_VALUE)
  })

  it('tells the agent once at its first turn, and its resumed turn lets more agents move', async () => {
    const until = new Date(Date.parse((await rootMoves.get(agent.task.id))?.at ?? '') + 14 * 86_400_000)
    const line = (await rootMovePreface(agent.task.id))?.text ?? ''
    expect(line).toContain(
      `Seti moved your folders into your root ${root} while you were idle: your working directory is ` +
        `${path.join(rw, 'work', 'widget')} and your files are in ${path.join(root, 'files')}.`,
    )
    expect(line).toContain(`stay as they are until ${until.toISOString().slice(0, 10)}`)
    expect(movesAllowed(await rootMoves.all())).toBe(0)
    await checkMovedTurn(agent.task.id, 'error')
    expect((await rootMoves.get(agent.task.id))?.first_turn_at).toBeNull()
    await checkMovedTurn(agent.task.id, 'idle')
    expect(await rootMoves.get(agent.task.id)).toMatchObject({ resumed: true })
    expect(movesAllowed(await rootMoves.all())).toBe(3)
    expect((await auditEvents.latest('task.root_move_checked'))?.detail).toMatchObject({ resumed: true })
  })

  it('moves an agent once: a second try finds a root and changes nothing', async () => {
    expect(await moveIntoRoot(agent.task.id)).toEqual({ moved: false, reason: 'it has a root', lasting: true })
    expect(await previewRootMove(await reload(agent.task.id))).toBeNull()
    expect((await planRootMove(agent.task)).refusal?.reason).toBe(`${root} already exists`)
  })

  it('removes the links at the old paths, and the emptied sandbox folder, as archive does', async () => {
    fs.unlinkSync(path.join(agent.sandbox, 'ssh'))
    fs.symlinkSync('/elsewhere', path.join(agent.sandbox, 'ssh'))
    await removeRootLinks(agent.task)
    expect(fs.existsSync(agent.work)).toBe(false)
    expect(fs.existsSync(agent.workspace)).toBe(false)
    expect(fs.readlinkSync(path.join(agent.sandbox, 'ssh'))).toBe('/elsewhere')
    expect(fs.readdirSync(agent.sandbox)).toEqual(['ssh'])
    expect(realDir(path.join(rw, 'work', 'widget'))).toBe(true)
    expect((await rootMoves.get(agent.task.id))?.links).toEqual([])
    expect((await auditEvents.latest('task.root_links_removed'))?.detail).toMatchObject({
      kept: [`${path.join(agent.sandbox, 'ssh')} is no longer the link to ${path.join(root, 'ssh')}`],
    })
    fs.unlinkSync(path.join(agent.sandbox, 'ssh'))
    await removeRootLinks(agent.task)
    expect(fs.existsSync(agent.sandbox)).toBe(true)
  })
})
