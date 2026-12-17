import fs from 'node:fs'
import path from 'node:path'
import { extraDirs, secretNameProblem, type SandboxPolicy, type Task, type TerminalFolder } from '@seti/shared'
import { AGENTS_ROOT, CLAUDE_HOME, SCRATCH_ROOT, WORKTREE_ROOT } from './config.js'
import { withinFolder } from './path-within.js'
import { SHELL_STARTUP } from './sandbox-codex.js'
import type { Mount } from './sandbox-mounts.js'
import { sandboxHiddenPaths, setiHomePaths, type SandboxContext } from './sandbox.js'
import { WORKSPACE_ROOT } from './workspace/dir.js'

/** Runtime logins and sessions, browser profiles, key stores and the shell's startup files. */
const HOME_REFUSED = [
  '.claude',
  '.claude.json',
  '.codex',
  '.gemini',
  '.mozilla',
  '.config/google-chrome',
  '.config/chromium',
  '.config/BraveSoftware',
  '.config/microsoft-edge',
  '.local/share/keyrings',
  '.pki',
  '.password-store',
  ...SHELL_STARTUP,
]

/** Folders outside the home that the sandbox owns or builds for itself. */
const ROOT_REFUSED = ['/proc', '/dev', '/sys', '/run', '/tmp', '/var', '/etc', '/boot', '/root']

/** How far the warning walks a folder for names that look like keys or credentials. */
const SCAN_ENTRIES = 5000
const SCAN_FOUND = 3

/** Tool configs that commonly hold tokens under names the shared rules do not flag. */
const TOKEN_FILES = [
  /(^|\/)rclone\.conf$/,
  /(^|\/)\.?npmrc$/,
  /(^|\/)\.?pypirc$/,
  /(^|\/)kubeconfig$/i,
  /(^|\/)\.?kube\/config$/,
  /(^|\/)\.?docker\/config\.json$/,
  /(^|\/)gh\/hosts\.yml$/,
  /(^|\/)hosts\.yml$/,
]

/** A name the warning flags: the shared key and credential names, and the token configs above. */
const looksSecret = (relative: string) =>
  secretNameProblem(relative) !== null || TOKEN_FILES.some((pattern) => pattern.test(relative))

/** What a check reads besides the path: the home, the hidden paths and what agents can write. */
export interface FolderWorld {
  ctx: SandboxContext
  policy: SandboxPolicy
  /** Every folder an agent that is not archived can write, and Seti's own agent folders. */
  writable: readonly string[]
  /** Agents that run outside the sandbox, which reach everything the user can. */
  unsandboxed: number
}

/** One listed path: absolute as given, resolved through its links, and why it is left out. */
export interface FolderCheck {
  given: string
  absolute: string
  real: string
  problem: string | null
}

const overlaps = (a: string, b: string) => withinFolder(a, b) || withinFolder(b, a)

/** The home's top-level folders without a dot, which home access lets an agent edit. */
async function homeFolders(home: string): Promise<string[]> {
  try {
    const entries = await fs.promises.readdir(home, { withFileTypes: true })
    return entries
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
      .map((entry) => path.join(home, entry.name))
  } catch {
    return []
  }
}

/** Seti's agent folders and what the agents given can write: their folders, and home access. */
export async function agentWritable(
  home: string,
  agents: readonly Pick<Task, 'cwd' | 'repos' | 'dirs' | 'home_access'>[],
): Promise<string[]> {
  const own = agents.flatMap((task) => [task.cwd, ...extraDirs(task)])
  const shared = agents.some((task) => task.home_access) ? await homeFolders(home) : []
  return [AGENTS_ROOT, WORKTREE_ROOT, WORKSPACE_ROOT, SCRATCH_ROOT, ...own, ...shared]
}

/** Why one path, as given or as resolved, cannot be shown; null when it can. */
function pathProblem(file: string, world: FolderWorld): string | null {
  const { ctx } = world
  if (file === '/' || withinFolder(ctx.home, file)) {
    return 'is the home folder or holds it'
  }
  if (!withinFolder(file, ctx.home) && ROOT_REFUSED.some((dir) => overlaps(file, dir))) {
    return 'is a system folder the sandbox makes for itself'
  }
  if ([...setiHomePaths(ctx), CLAUDE_HOME].some((dir) => overlaps(file, dir))) {
    return "is Seti's or Claude Code's own data"
  }
  if (sandboxHiddenPaths(world.policy, ctx).some((dir) => overlaps(file, dir))) {
    return 'holds keys or credentials the sandbox hides'
  }
  if (HOME_REFUSED.some((name) => overlaps(file, path.join(ctx.home, name)))) {
    return 'is a runtime login, browser profile, key store or shell startup file'
  }
  if (world.writable.some((dir) => overlaps(file, dir))) {
    return 'is a folder an agent can write'
  }
  return null
}

const expand = (given: string, home: string) =>
  path.normalize(given.startsWith('~/') ? path.join(home, given.slice(2)) : given)

/** Checks one listed path as given and as its links resolve. */
export function checkFolder(given: string, world: FolderWorld): FolderCheck {
  const absolute = expand(given, world.ctx.home)
  let real = absolute
  try {
    real = fs.realpathSync(absolute)
  } catch {
    return { given, absolute, real, problem: 'does not exist' }
  }
  const named = fs.statSync(real).isFile() ? secretNameProblem(path.basename(real)) : null
  const problem = pathProblem(absolute, world) ?? pathProblem(real, world) ?? named
  return { given, absolute, real, problem }
}

async function entriesOf(dir: string): Promise<fs.Dirent[]> {
  try {
    return await fs.promises.readdir(dir, { withFileTypes: true, encoding: 'utf8' })
  } catch {
    return []
  }
}

/** A few paths in a folder whose names look like keys or credentials; `.git` folders are skipped. */
async function secretNames(root: string): Promise<string[]> {
  const stat = await fs.promises.stat(root).catch(() => null)
  if (stat?.isDirectory() !== true) {
    return stat?.isFile() === true && looksSecret(path.basename(root)) ? [path.basename(root)] : []
  }
  const found: string[] = []
  const queue = [root]
  let seen = 0
  while (queue.length > 0 && found.length < SCAN_FOUND && seen < SCAN_ENTRIES) {
    const dir = queue.shift() ?? root
    for (const entry of (await entriesOf(dir)).filter((item) => item.name !== '.git')) {
      seen += 1
      const relative = path.relative(root, path.join(dir, entry.name))
      if (looksSecret(relative)) {
        found.push(relative)
      } else if (entry.isDirectory()) {
        queue.push(path.join(dir, entry.name))
      }
    }
  }
  return found.slice(0, SCAN_FOUND)
}

/** Where a terminal whose home is `sandboxHome` shows a listed path. */
const shownAt = (absolute: string, home: string, sandboxHome: string) =>
  withinFolder(absolute, home) ? path.join(sandboxHome, path.relative(home, absolute)) : absolute

/** The listed paths as the settings page shows them, the home folder written as `~`. */
export async function describeFolders(checks: readonly FolderCheck[], home: string): Promise<TerminalFolder[]> {
  const tilde = (file: string) => (withinFolder(file, home) ? `~${file.slice(home.length)}` : file)
  return Promise.all(
    checks.map(async (check) => ({
      path: check.given,
      shown_at: tilde(check.absolute),
      problem: check.problem,
      secret_names: check.problem === null ? await secretNames(check.real) : [],
    })),
  )
}

/** Read-only mounts of the paths that pass, parents before what they hold. */
export function folderMounts(checks: readonly FolderCheck[], home: string, sandboxHome: string): Mount[] {
  return checks
    .filter((check) => check.problem === null)
    .map((check): Mount => ({ kind: 'ro-bind', src: check.real, dest: shownAt(check.absolute, home, sandboxHome) }))
    .sort((a, b) => a.dest.localeCompare(b.dest, 'en'))
}
