import fs from 'node:fs'
import path from 'node:path'
import { extraDirs, type Task } from '@seti/shared'
import { agentPaths, writableBindOf, type AgentRef } from './agent-paths.js'
import { requireRootEntries } from './agent-root.js'
import { SANDBOX_SHIMS, writeGitShim } from './git-shim.js'
import type { SandboxPlan } from './launch-plan.js'
import { borrowedServers, ownProjects, readHostConfig } from './mcp-borrowed.js'
import { headerCovers, sandboxClaudeJson } from './sandbox-claude-json.js'
import { CODEX_DIR, codexMountPoints, EMPTY_DIR, EMPTY_FILE, SHELL_STARTUP, SKILLS_HOME } from './sandbox-codex.js'
import { prepareGemini } from './sandbox-gemini.js'
import { forgetSandboxSignIns, mcpTokens, proxiedServers, signedInServers } from './sandbox-mcp.js'
import { mountProblem } from './sandbox-mount-rules.js'
import { checkoutOf, SANDBOX_RUN, type Maintenance, type SandboxLayout } from './sandbox-mounts.js'
import { writeToolShell } from './tool-shell.js'

/** Where the sandbox sees the prefix its tools start through, in its read-only run directory. */
export const SANDBOX_TOOL_SHELL = `${SANDBOX_RUN}/tool-shell`

/** Where a bare maintenance session of the agent works: an empty folder of its own. */
export const bareWorkDir = (agent: AgentRef) => path.join(agentPaths(agent).maintenance, 'work')

/** The folders a sandbox works in: the agent's, or for a bare session only its empty folder. */
export function workOf(task: Task, maintenance: Maintenance | undefined) {
  if (maintenance?.bare === true) {
    return { cwd: bareWorkDir(task), dirs: [], readDirs: [], homeAccess: false, workspace: null }
  }
  const { cwd, read_dirs: readDirs, home_access: homeAccess } = task
  return { cwd, dirs: extraDirs(task), readDirs, homeAccess, workspace: agentPaths(task).files }
}

/** A sandbox's own state folder and the host folders behind its home and /tmp. */
export interface SandboxFolders {
  dir: string
  home: string
  tmp: string
  /** A rooted agent's writable folder, which its own session binds whole. */
  rw?: string
}

/**
 * The sandbox's own folders: the agent's, or a maintenance session's own state folder with its
 * home and /tmp inside, since it must not write the agent's.
 */
export function sandboxFolders(task: Task, maintenance: Maintenance | undefined): SandboxFolders {
  const folders = agentPaths(task)
  if (maintenance !== undefined) {
    const dir = folders.maintenance
    return { dir, home: path.join(dir, 'home'), tmp: path.join(dir, 'tmp') }
  }
  const rw = writableBindOf(task)
  return { dir: folders.state, home: folders.home, tmp: folders.tmp, ...(rw === null ? {} : { rw }) }
}

/**
 * Makes the sandbox's state folders and writes its run files. A rooted agent's own folders must
 * each still be a real folder: the agent could have swapped one for a symlink to elsewhere.
 */
export function prepareDirs(task: Task, own: SandboxFolders): void {
  if (own.rw !== undefined) {
    requireRootEntries(task)
  }
  const run = path.join(own.dir, 'run')
  for (const dir of [own.home, own.tmp, run]) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  }
  fs.chmodSync(own.dir, 0o700)
  writeToolShell(path.join(run, path.basename(SANDBOX_TOOL_SHELL)))
  writeGitShim(path.join(run, path.basename(SANDBOX_SHIMS)))
}

/** Checks the work folders can be mounted and makes the ones Seti owns. */
export function prepareWork(layout: SandboxLayout, readDirs: readonly string[]): void {
  if (layout.maintenance?.bare === true) {
    fs.mkdirSync(layout.cwd, { recursive: true, mode: 0o700 })
    return
  }
  for (const workDir of [layout.cwd, ...layout.dirs, ...readDirs]) {
    const problem = mountProblem(workDir, layout)
    if (problem !== null) {
      throw new Error(`The sandbox cannot run this agent: ${problem}. Give it a narrower folder, such as one project.`)
    }
  }
  if (layout.workspace !== undefined && layout.workspace !== null) {
    fs.mkdirSync(layout.workspace, { recursive: true, mode: 0o700 })
  }
}

/**
 * Claude Code's configuration in the agent's private home, filtered to what the agent may use;
 * a server Seti runs on the host reaches it through the relay instead.
 */
function prepareClaude(task: Task, plan: SandboxPlan, layout: SandboxLayout, home: string): void {
  const projects = [task.cwd, checkoutOf(task.cwd, layout) ?? task.cwd]
  const denied = new Set(plan.denied)
  const hostConfig = readHostConfig()
  sandboxClaudeJson(hostConfig, path.join(home, '.claude.json'), {
    signedIn: new Set([...signedInServers(), ...(plan.grant.mcpBearers ?? [])]),
    projects: [...new Set(projects)],
    denied: new Set([...denied, ...plan.hosted]),
    covered: headerCovers(plan.grant.connections),
    borrowed: borrowedServers(hostConfig, ownProjects(task.cwd), (name) => plan.borrowed.includes(name)),
  })
  forgetSandboxSignIns(
    path.join(home, '.claude'),
    new Set([...proxiedServers(mcpTokens, denied), ...(plan.grant.mcpBearers ?? [])]),
  )
}

/** Codex's home in the agent's private home, with the places its locked files are mounted on. */
function prepareCodex(dir: string, home: string): void {
  const { files, dirs } = codexMountPoints(home)
  const skillsHome = [path.join(dir, SKILLS_HOME), path.join(dir, SKILLS_HOME, 'skills')]
  for (const folder of [path.join(home, CODEX_DIR), path.join(dir, EMPTY_DIR), ...skillsHome, ...dirs]) {
    fs.mkdirSync(folder, { recursive: true, mode: 0o700 })
  }
  for (const file of [...files, path.join(dir, EMPTY_FILE)]) {
    fs.closeSync(fs.openSync(file, 'a', 0o600))
  }
}

/** The runtime's own files in the sandbox's home: Codex's, Gemini CLI's or Claude Code's. */
export function prepareRuntime(task: Task, plan: SandboxPlan, layout: SandboxLayout, own: SandboxFolders): void {
  if (plan.codex !== undefined) {
    prepareCodex(own.dir, own.home)
  } else if (plan.gemini !== undefined) {
    prepareGemini(own.dir, own.home, layout)
  } else if (layout.maintenance?.bare !== true) {
    prepareClaude(task, plan, layout, own.home)
    prepareShellStartup(own.home)
  }
}

/**
 * The shell's startup files in the private home, which Claude Code's mounts cover with blanks,
 * and its snapshot folder as a plain folder: a link or file left there would steer that cover.
 */
function prepareShellStartup(home: string): void {
  for (const file of SHELL_STARTUP.map((name) => path.join(home, name))) {
    fs.closeSync(fs.openSync(file, 'a', 0o600))
  }
  const snapshots = path.join(home, '.claude', 'shell-snapshots')
  const found = fs.lstatSync(snapshots, { throwIfNoEntry: false })
  if (found !== undefined && !found.isDirectory()) {
    fs.unlinkSync(snapshots)
  }
}
