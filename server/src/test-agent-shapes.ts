import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { Task } from '@seti/shared'
import { AGENTS_ROOT, CLAUDE_HOME, SCRATCH_ROOT, WORKTREE_ROOT } from './config.js'
import { repos, sql, tasks } from './db.js'
import { projectSlug } from './sandbox-mounts.js'
import { taskLocation } from './store/task-location.js'
import { ageAll, fillSandbox, fillWorkspace, git, quiet, reload, upstream, write } from './test-old-agent.js'

/** One transcript entry as Claude Code writes it, with the working directory it ran in. */
export const entry = (cwd: string, text: string) =>
  `${JSON.stringify({ parentUuid: null, type: 'user', cwd, message: { role: 'user', content: text } })}\n`

/** A session of the agent filed under the folder it ran in, as Claude Code files it. */
export function session(cwd: string, sessionId: string, ...cwds: string[]): string {
  const file = path.join(CLAUDE_HOME, 'projects', projectSlug(cwd), `${sessionId}.jsonl`)
  write(file, [cwd, ...cwds].map((dir) => entry(dir, 'hello')).join(''))
  return file
}

/** How a test agent of the older layout is set up besides its folders. */
interface Setup {
  sandbox?: boolean
  homeAccess?: boolean
}

async function insert(id: string, title: string, cwd: string, setup: Setup & { repo?: string }) {
  const sessionId = randomUUID()
  const repo = setup.repo ?? null
  await tasks.insert({
    id,
    title,
    repo_id: repo,
    cwd,
    worktree: repo !== null,
    pr_urls: [],
    sandbox: setup.sandbox ?? true,
    home_access: setup.homeAccess ?? false,
  })
  await tasks.setSession(id, { sessionId, permissionMode: null, model: 'claude-test' })
  return sessionId
}

/** An agent of the older layout working in a worktree Seti made of a checkout of the user's. */
export interface WorktreeAgent {
  task: Task
  /** The user's checkout, which stays where it is. */
  main: string
  worktree: string
  /** The repository's record of where the worktree is. */
  record: string
  workspace: string
  sessionId: string
}

/** The user's checkout registered as a repo, as Seti registers one it makes worktrees of. */
async function registered(main: string): Promise<string> {
  const id = `repo-${randomUUID().slice(0, 8)}`
  await repos.insert({ id, slug: `acme/${id}`, path: main, base_branch: 'main', created_at: '2026-01-01' })
  return id
}

/**
 * An idle agent whose working directory is a linked worktree in Seti's worktree folder, as Seti
 * made one for a ticket in a checkout of the user's it registered, with a session filed under it.
 */
export async function worktreeAgent(title: string, setup: Setup = {}): Promise<WorktreeAgent> {
  const id = randomUUID()
  fs.mkdirSync(AGENTS_ROOT, { recursive: true, mode: 0o700 })
  const main = upstream('product')
  const worktree = path.join(WORKTREE_ROOT, `product-${id.slice(0, 8)}`)
  git(main, 'worktree', 'add', '-q', worktree, '-b', `ticket-${id.slice(0, 8)}`)
  write(path.join(worktree, 'notes.md'), '# Notes\n')
  const workspace = fillWorkspace(id)
  if (setup.sandbox !== false) {
    fillSandbox(id)
  }
  const sessionId = await insert(id, title, worktree, { ...setup, repo: await registered(main) })
  session(worktree, sessionId)
  await ageAll()
  await quiet(id)
  const record = path.join(main, '.git', 'worktrees', path.basename(worktree), 'gitdir')
  return { task: await reload(id), main, worktree, record, workspace, sessionId }
}

/** An agent of the older layout working in a subfolder of the folder Seti made for it. */
export interface NestedAgent {
  task: Task
  work: string
  cwd: string
  workspace: string
  sessionId: string
}

/**
 * An idle agent whose working directory is a subfolder of the folder Seti made for it, that
 * folder listed read-only, with sessions filed under both, as when it once worked in the folder.
 */
export async function nestedAgent(title: string, setup: Setup = {}): Promise<NestedAgent> {
  const id = randomUUID()
  fs.mkdirSync(AGENTS_ROOT, { recursive: true, mode: 0o700 })
  const work = path.join(SCRATCH_ROOT, `nested-${id.slice(0, 8)}`)
  const cwd = path.join(work, 'service')
  write(path.join(cwd, 'main.py'), 'print("ok")\n')
  write(path.join(work, 'plan.md'), '# Plan\n')
  const workspace = fillWorkspace(id)
  if (setup.sandbox !== false) {
    fillSandbox(id)
  }
  const sessionId = await insert(id, title, cwd, setup)
  await taskLocation.addDir(id, work, true)
  session(cwd, sessionId)
  session(work, randomUUID())
  await ageAll()
  await quiet(id)
  return { task: await reload(id), work, cwd, workspace, sessionId }
}

/** Turns the agent's Docker switch on, as the user does. */
export async function dockerOn(taskId: string): Promise<void> {
  await sql`UPDATE task SET docker = TRUE WHERE id = ${taskId}`
}
