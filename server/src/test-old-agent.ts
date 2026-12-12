import { execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { createShareInput, type Task } from '@seti/shared'
import { AGENTS_ROOT, CLAUDE_HOME, SANDBOX_ROOT, SCRATCH_ROOT, SETI_HOME } from './config.js'
import { sql, tasks } from './db.js'
import { sandboxDirOf } from './owned-dirs.js'
import { projectSlug } from './sandbox-mounts.js'
import { createShare } from './shares.js'
import { taskLocation } from './store/task-location.js'
import { WORKSPACE_ROOT, workspaceDir } from './workspace/dir.js'

const DAY_MS = 24 * 60 * 60_000
const TWO_DAYS_AGO = new Date(Date.now() - 2 * DAY_MS)
/** A value no audit, listing or log of a move may ever show. */
export const SECRET_VALUE = 'not-a-real-token-but-never-shown'

const GIT_ENV = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' }
const IDENTITY = ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid']

export function git(cwd: string, ...args: string[]): string {
  // eslint-disable-next-line sonarjs/no-os-command-from-path -- tests use the git on PATH like the server
  return execFileSync('git', [...IDENTITY, ...args], { cwd, env: GIT_ENV, stdio: 'pipe' })
    .toString()
    .trim()
}

export function write(file: string, text: string, mode = 0o644): void {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, text, { mode })
}

/** An upstream repository with one commit, which the agent clones. */
export function upstream(name: string): string {
  const dir = fs.mkdtempSync(path.join(path.dirname(SETI_HOME), `${name}-`))
  git(dir, 'init', '-q', '--initial-branch=main')
  write(path.join(dir, 'README.md'), `# ${name}\n`)
  write(path.join(dir, '.gitignore'), '.venv/\n')
  git(dir, 'add', '.')
  git(dir, 'commit', '-q', '-m', 'first')
  return dir
}

/** What an older-layout agent holds, as Seti made it and as an agent filled it. */
export interface OldAgent {
  task: Task
  work: string
  clone: string
  worktree: string
  workspace: string
  sandbox: string
  sessionId: string
  /** The script in the clone's venv whose shebang names the venv's interpreter by absolute path. */
  tool: string
}

/** A clone with a worktree beside it, a venv whose script names its interpreter absolutely. */
function fillWork(work: string): { clone: string; worktree: string; tool: string } {
  const clone = path.join(work, 'widget')
  git(work, 'clone', '-q', upstream('widget'), clone)
  const worktree = path.join(work, 'widget-fix')
  git(clone, 'worktree', 'add', '-q', worktree, '-b', 'fix')
  const bin = path.join(clone, '.venv', 'bin')
  write(path.join(bin, 'python'), '#!/bin/sh\necho "venv ok $1"\n', 0o755)
  const tool = path.join(bin, 'tool')
  write(tool, `#!${path.join(bin, 'python')}\n`, 0o755)
  write(path.join(work, 'notes', 'plan.md'), '# Plan\n')
  return { clone, worktree, tool }
}

/** Claude Code's project folders: the session where the agent works now, memory where it began. */
function fillProjects(work: string, cwd: string, sessionId: string): void {
  const projects = path.join(CLAUDE_HOME, 'projects')
  write(path.join(projects, projectSlug(cwd), `${sessionId}.jsonl`), '{"type":"user","message":"hello"}\n')
  write(path.join(projects, projectSlug(cwd), 'memory', 'MEMORY.md'), '- the widget lives in widget\n')
  write(path.join(projects, projectSlug(work), 'memory', 'MEMORY.md'), '- started here\n')
}

export function fillWorkspace(id: string): string {
  const workspace = workspaceDir(id)
  write(path.join(workspace, 'chat.md'), '# Chat\n')
  write(path.join(workspace, 'report.md'), '# Report\n\nAll good.\n')
  write(path.join(workspace, 'secrets', 'GITHUB_TOKEN'), SECRET_VALUE, 0o600)
  return workspace
}

export function fillSandbox(id: string): string {
  const sandbox = sandboxDirOf(id)
  write(path.join(sandbox, 'home', '.bashrc'), 'export EDITOR=vi\n')
  write(path.join(sandbox, 'home', '.cache', 'uv', 'wheel.bin'), 'wheel\n')
  write(path.join(sandbox, 'tmp', 'build.log'), 'built\n')
  write(path.join(sandbox, 'run', 'env'), 'SETI_SANDBOX=1\n')
  write(path.join(sandbox, 'ssh', 'config'), 'Host example\n')
  write(path.join(sandbox, 'plugin-data', 'state.json'), '{}\n')
  return sandbox
}

/** Sets each folder and everything in it two days back, past the move's quiet day. */
async function age(...dirs: string[]): Promise<void> {
  for (const dir of dirs) {
    const stat = fs.lstatSync(dir, { throwIfNoEntry: false })
    if (stat?.isDirectory() === true) {
      await age(...(await fs.promises.readdir(dir)).map((name) => path.join(dir, name)))
    }
    if (stat !== undefined) {
      fs.lutimesSync(dir, TWO_DAYS_AGO, TWO_DAYS_AGO)
    }
  }
}

/** Ages every folder Seti keeps for agents and Claude Code's project folders. */
export async function ageAll(): Promise<void> {
  await age(SCRATCH_ROOT, WORKSPACE_ROOT, SANDBOX_ROOT, AGENTS_ROOT, path.join(CLAUDE_HOME, 'projects'))
}

/** Sets the agent's last activity two days back. */
export async function quiet(taskId: string): Promise<void> {
  await sql`UPDATE task SET updated_at = ${TWO_DAYS_AGO.toISOString()} WHERE id = ${taskId}`
}

export async function reload(taskId: string): Promise<Task> {
  const task = await tasks.get(taskId)
  if (task === undefined) {
    throw new Error(`no task ${taskId}`)
  }
  return task
}

/**
 * An idle agent of the older layout, as a weeks-old one looks: a work folder holding a clone, a
 * worktree and a venv, the session now in the clone with the work folder still attached, Claude
 * Code project folders with a transcript and auto memory, a workspace with files, secrets and
 * two shared files, and a sandbox folder with a home, /tmp, run and ssh files.
 */
export async function oldAgent(title: string): Promise<OldAgent> {
  const id = randomUUID()
  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-')
  const work = path.join(SCRATCH_ROOT, `${slug}-${id.slice(0, 8)}`)
  fs.mkdirSync(work, { recursive: true })
  fs.mkdirSync(AGENTS_ROOT, { recursive: true, mode: 0o700 })
  const { clone, worktree, tool } = fillWork(work)
  const sessionId = randomUUID()
  fillProjects(work, clone, sessionId)
  const workspace = fillWorkspace(id)
  const sandbox = fillSandbox(id)
  await tasks.insert({ id, title, repo_id: null, cwd: clone, worktree: false, pr_urls: [] })
  await taskLocation.addDir(id, work, false)
  await tasks.setSession(id, { sessionId, permissionMode: null, model: 'claude-test' })
  await shareFile(id, 'workspace', 'report.md')
  await shareFile(id, 'cwd', 'README.md')
  await ageAll()
  await quiet(id)
  return { task: await reload(id), work, clone, worktree, workspace, sandbox, sessionId, tool }
}

async function shareFile(taskId: string, root: string, file: string): Promise<string> {
  const link = await createShare(taskId, createShareInput.parse({ root, path: file }), 'https://seti.example')
  return link.share.id
}

/** One entry of a listing: its kind and mode, a file's content hash or a link's target. */
function entryOf(full: string): string {
  const stat = fs.lstatSync(full)
  const mode = (stat.mode & 0o7777).toString(8)
  if (stat.isSymbolicLink()) {
    return `link ${fs.readlinkSync(full)}`
  }
  if (stat.isDirectory()) {
    return `dir ${mode}`
  }
  const hash = createHash('sha256').update(fs.readFileSync(full)).digest('hex')
  return `file ${mode} ${hash}`
}

async function walk(dir: string, into: Map<string, string>): Promise<void> {
  const stat = fs.lstatSync(dir, { throwIfNoEntry: false })
  if (stat === undefined) {
    return
  }
  into.set(dir, entryOf(dir))
  if (!stat.isDirectory()) {
    return
  }
  const names = (await fs.promises.readdir(dir)).toSorted((a, b) => a.localeCompare(b, 'en'))
  for (const name of names) {
    await walk(path.join(dir, name), into)
  }
}

/**
 * Every path in Seti's roots and Claude Code's project folders with its kind, mode and content
 * hash or link target, never through a symlink: two equal listings are the same tree byte for
 * byte, modification times aside.
 */
export async function listing(): Promise<Map<string, string>> {
  const all = new Map<string, string>()
  for (const root of [SCRATCH_ROOT, WORKSPACE_ROOT, SANDBOX_ROOT, AGENTS_ROOT, path.join(CLAUDE_HOME, 'projects')]) {
    await walk(root, all)
  }
  return all
}
