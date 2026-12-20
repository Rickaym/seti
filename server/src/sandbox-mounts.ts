import fs from 'node:fs'
import path from 'node:path'
import { canonicalRoot, gitDirs, repoTop } from './git-dirs.js'
import { folderIndex, type FolderIndex, withinFolder } from './path-within.js'
import { codexLocks, type CodexMountOptions } from './sandbox-codex.js'
import { folderSettingsGuards } from './sandbox-folder-settings.js'
import { geminiLocks } from './sandbox-gemini.js'
import { homeInside, inHomeInside, privateMounts, sshMounts } from './sandbox-home.js'
import { mountProblem, type AgentsRule } from './sandbox-mount-rules.js'
import { inMovedWorktree, movedLinks, type MovedFrom } from './sandbox-moved.js'
import { pluginMounts, type PluginSource } from './sandbox-plugin-sources.js'
import { readOnlyWork } from './sandbox-read-only.js'
import { resolverMounts } from './sandbox-resolver.js'
import type { SandboxSsh } from './sandbox-ssh-files.js'
import { pathLocks, shellStartupLocks } from './sandbox-startup.js'

export type Mount =
  | { kind: 'bind' | 'ro-bind'; src: string; dest: string; optional?: true }
  | { kind: 'tmpfs' | 'mask'; dest: string }
  | { kind: 'symlink'; target: string; dest: string }

/** Where a sandbox finds the proxy socket and the CA files, inside its own /run. */
export const SANDBOX_RUN = '/run/seti'
export const SANDBOX_CA = '/run/seti-ca'

/** What a task's sandbox is built from; every path is absolute and as the host sees it. */
export interface SandboxLayout extends CodexMountOptions {
  home: string
  setiHome: string
  worktreeRoot: string
  claudeHome: string
  /** The task's own state: its home, /tmp, plugin data and proxy socket directory. */
  taskDir: string
  cwd: string
  /** Further directories the task works in, read-write like cwd. */
  dirs: readonly string[]
  /** An older agent's sandbox also shows the user's top-level home folders, writable. */
  homeAccess?: boolean
  /** Where Seti makes each agent's own folder; a repository in there is the agent's to change. */
  ownRoot?: string
  /**
   * A rooted agent's one writable folder, holding its home, /tmp and working folder, bound at its
   * own path: the sandbox's $HOME is its home there and /tmp a link to its tmp, so links and
   * renames work between them. Shared caches are not mounted, so every cache follows the home.
   */
  rw?: string
  /** Where agents' roots lie, and the task's own folders there, the only ones that may be mounted. */
  agents: AgentsRule
  /** The task's Seti workspace, read-write although it lives in Seti's own data. */
  workspace?: string | null
  /** Read-only extras such as the Claude Code binary and local plugin folders. */
  readOnly: readonly string[]
  /** A Claude Code agent's checked local plugin marketplaces, at the paths Claude Code recorded. */
  pluginSources?: readonly PluginSource[]
  caDir: string
  systemBundle: string | null
  /** The sandbox's copy of the CA's NSS database, mounted as `~/.pki/nssdb` for Chromium and Chrome. */
  browserDb: string | null
  /** Credentials and user-hidden paths, masked wherever a mounted directory contains them. */
  hidden: readonly string[]
  /** Home folders kept out of the code share but not secret; pinned read-only extras may sit inside. */
  excluded?: readonly string[]
  pathEnv: string
  sessionId: string | null
  /** Its own network, or this machine's for Host network; absent, its own. */
  network?: 'own' | 'host'
  /** The task's generated ~/.ssh and the agent socket's directory, when it has ssh hosts. */
  ssh?: SandboxSsh | null
  /**
   * A maintenance session: every folder above read-only except the agent's own memory folder and
   * these, mounted at their host path.
   */
  maintenance?: Maintenance
  /** A Codex agent: no Claude Code configuration, and Codex's own settings files read-only. */
  codex?: boolean
  /** A Gemini CLI agent: no Claude Code configuration, and Gemini CLI's settings files covered. */
  gemini?: boolean
  /** A rooted agent moved from the older layout: where its folders were, linked to where they are. */
  movedFrom?: MovedFrom
}

/**
 * A maintenance session's folders: `writable` besides its home and /tmp. A bare one, such as a
 * one-shot call, works in an empty folder and gets no memory folder or Claude Code state.
 */
export interface Maintenance {
  writable: readonly string[]
  bare?: true
}

const SYSTEM_DIRS = ['/usr', '/etc']
const ROOT_LINKS = ['/bin', '/sbin', '/lib', '/lib32', '/lib64', '/libx32']

/** Toolchains under the home directory that agents run, mounted read-only. */
const TOOLCHAINS = ['.nvm', '.rustup', '.local/share/uv', '.bun/bin', '.deno/bin', '.gitconfig', '.config/git']

/** Claude Code configuration the sandbox reads; sessions and credentials are not among it. */
const CLAUDE_CONFIG = [
  'settings.json',
  'CLAUDE.md',
  'skills',
  'agents',
  'commands',
  'plugins',
  'output-styles',
  'hooks',
  'keybindings.json',
]

const exists = (file: string) => fs.existsSync(file)

/** The project folder name Claude Code files a directory's sessions under. */
export function projectSlug(dir: string): string {
  const slug = dir.replace(/[^a-zA-Z0-9]/g, '-')
  if (slug.length <= 200) {
    return slug
  }
  let hash = 0
  for (let i = 0; i < dir.length; i++) {
    hash = (Math.imul(hash, 31) + dir.charCodeAt(i)) | 0
  }
  return `${slug.slice(0, 200)}-${Math.abs(hash).toString(36)}`
}

interface GitMounts {
  writable: string[]
  guards: string[]
  common: string | null
}

/** A read-only cover for a file or folder, made empty first where it does not exist yet. */
function covered(target: string, folder: boolean): string {
  if (folder) {
    fs.mkdirSync(target, { recursive: true })
  } else if (!exists(target)) {
    fs.closeSync(fs.openSync(target, 'a'))
  }
  return target
}

/**
 * The shared .git a worktree writes commits into, and read-only covers for what git reads as
 * config or code there, made before the sandbox starts so that the agent cannot create them
 * later: the config, the main checkout's config.worktree, the hooks and, for a worktree, the
 * submodules' git folders, which hold their own config and hooks.
 */
function gitMounts(dir: string): GitMounts {
  const git = gitDirs(dir)
  if (git === null) {
    return { writable: [], guards: [], common: null }
  }
  const guards = [
    path.join(git.common, 'config'),
    covered(path.join(git.common, 'config.worktree'), false),
    covered(path.join(git.common, 'hooks'), true),
  ]
  if (git.linked) {
    guards.push(
      path.join(dir, '.git'),
      covered(path.join(git.own, 'config.worktree'), false),
      covered(path.join(git.common, 'modules'), true),
    )
  }
  return { writable: git.linked ? [git.common] : [], guards: guards.filter(exists), common: git.common }
}

/**
 * Whether a path the host lacks is a worktree in the task's private home, which the sandbox shows
 * at the home path wherever no host folder is bound over it.
 */
function inPrivateHome(worktree: string, layout: SandboxLayout, bound: FolderIndex): boolean {
  if (!withinFolder(worktree, layout.home) || worktree === layout.home || bound.within(worktree) || exists(worktree)) {
    return false
  }
  return exists(path.join(layout.taskDir, 'home', path.relative(layout.home, worktree), '.git'))
}

/**
 * Admin folders of worktrees the sandbox cannot see, such as other tasks' worktrees; they stay
 * read-only so that `git worktree prune` inside cannot drop them for looking deleted.
 */
function unseenWorktrees(commons: readonly string[], seen: (worktree: string) => boolean): string[] {
  return commons.flatMap((common) => {
    const admin = path.join(common, 'worktrees')
    const names = fs.statSync(admin, { throwIfNoEntry: false })?.isDirectory() === true ? fs.readdirSync(admin) : []
    return names
      .map((name) => path.join(admin, name))
      .filter((entry) => {
        const pointer = path.join(entry, 'gitdir')
        if (!exists(pointer)) {
          return false
        }
        return !seen(path.dirname(path.resolve(entry, fs.readFileSync(pointer, 'utf8').trim())))
      })
  })
}

/** The system folders every sandbox and the git jail read: /usr, /etc and the root links. */
export function systemMounts(): Mount[] {
  const mounts: Mount[] = SYSTEM_DIRS.map((dir) => ({ kind: 'ro-bind', src: dir, dest: dir }))
  for (const link of ROOT_LINKS) {
    const stat = fs.lstatSync(link, { throwIfNoEntry: false })
    if (stat?.isSymbolicLink() === true) {
      mounts.push({ kind: 'symlink', target: fs.readlinkSync(link), dest: link })
    } else if (stat?.isDirectory() === true) {
      mounts.push({ kind: 'ro-bind', src: link, dest: link })
    }
  }
  return [
    ...mounts,
    { kind: 'tmpfs', dest: '/run' },
    { kind: 'tmpfs', dest: '/var' },
    { kind: 'symlink', target: '../run', dest: '/var/run' },
    { kind: 'symlink', target: '../tmp', dest: '/var/tmp' },
  ]
}

const isSystem = (dir: string) => [...SYSTEM_DIRS, ...ROOT_LINKS, '/snap'].some((root) => withinFolder(dir, root))

/** Directories on PATH outside the system ones, such as ~/.local/bin, mounted read-only. */
function pathDirs(layout: SandboxLayout): string[] {
  return layout.pathEnv
    .split(':')
    .filter((dir) => path.isAbsolute(dir) && !isSystem(dir) && exists(dir))
    .filter((dir) => !withinFolder(dir, layout.setiHome) && !withinFolder(dir, layout.claudeHome))
}

/** The one top-level home folder every sandbox shares for new checkouts. */
export const WORK_DIR = 'work'

/**
 * For an agent with home access only: the home directory's top-level folders without a dot, where
 * the user keeps code checkouts, and the shared work folder. Files and dot folders at the top
 * level are never among them. Every other agent sees none of them.
 */
function homeDirs(layout: SandboxLayout, hidden: FolderIndex): string[] {
  if (layout.homeAccess !== true) {
    return []
  }
  fs.mkdirSync(path.join(layout.home, WORK_DIR), { recursive: true })
  return fs
    .readdirSync(layout.home, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
    .map((entry) => path.join(layout.home, entry.name))
    .filter((dir) => !hidden.within(dir))
    .filter((dir) => !withinFolder(layout.setiHome, dir) && !withinFolder(layout.claudeHome, dir))
}

const NO_GIT: GitMounts = { writable: [], guards: [], common: null }

/**
 * What a work directory's repository adds to a sandbox without home access. A clone in the
 * agent's own folder is its own: no cover on its config and hooks, which Seti never runs. A
 * `.git` file that points outside the task's folders is honoured only in a worktree Seti made,
 * there or moved into the agent's root, since the agent could write that pointer itself to reach
 * a folder of the user's.
 */
function privateGitMounts(dir: string, layout: SandboxLayout, workDirs: readonly string[]): GitMounts {
  const git = gitMounts(dir)
  if (git.common === null) {
    return git
  }
  const common = git.common
  const mine = workDirs.some((root) => withinFolder(common, root))
  const own = layout.ownRoot !== undefined && dir !== layout.ownRoot && withinFolder(dir, layout.ownRoot)
  if (mine && own) {
    return { ...git, guards: [] }
  }
  const seti = withinFolder(dir, layout.worktreeRoot) || inMovedWorktree(dir, common, layout.movedFrom)
  return mine || seti ? git : NO_GIT
}

/** Hidden paths no pinned read-only file may lie in; merely excluded home folders may hold one. */
const secretIndex = (layout: SandboxLayout) =>
  folderIndex(layout.hidden.filter((entry) => !(layout.excluded ?? []).includes(entry)))

interface HostBinds {
  writable: string[]
  readOnly: string[]
  /** Toolchains a rooted agent's sandbox shows again in its own home, as their host paths. */
  homeTools: string[]
  guards: string[]
}

/**
 * The folders bound writable at their own paths. A rooted agent's writable folder holds its
 * working folder, so nothing inside it is bound again: a second bind of one disk is another
 * mount, where hard links and renames from the home or /tmp fail. No cache folder of the user's
 * is bound: every agent's caches follow its own home, which no other agent can write.
 */
function writableDirs(layout: SandboxLayout, own: readonly string[]): string[] {
  const { rw } = layout
  return rw === undefined ? [...own] : [rw, ...own.filter((dir) => !withinFolder(dir, rw))]
}

/** Binds from the host at the same path, with writable ones listed separately. */
function hostBinds(layout: SandboxLayout): HostBinds {
  const hidden = folderIndex(layout.hidden)
  const shown = (dir: string) => !hidden.within(dir) && exists(dir)
  const workDirs = [layout.cwd, ...layout.dirs]
  const code = homeDirs(layout, hidden)
  const git =
    layout.homeAccess === true
      ? [...workDirs, ...code].map(gitMounts)
      : workDirs.map((dir) => privateGitMounts(dir, layout, workDirs))
  const commons = [...new Set(git.flatMap((entry) => entry.writable))].filter(
    (dir) => mountProblem(dir, layout) === null,
  )
  const writable = writableDirs(layout, [...workDirs, ...code, ...commons])
  const inWritable = folderIndex(writable)
  const secrets = secretIndex(layout)
  const pinned = layout.readOnly.filter((file) => !secrets.within(file) && exists(file))
  const toolchains = TOOLCHAINS.map((entry) => path.join(layout.home, entry))
  const readOnly = [
    ...[...toolchains, ...pathDirs(layout), path.dirname(path.dirname(process.execPath))].filter(shown),
    ...pinned,
  ].filter((dir) => !isSystem(dir) && !inWritable.within(dir))
  const repos = [...new Set(git.flatMap((entry) => (entry.common === null ? [] : [entry.common])))]
  const bound = folderIndex([...writable, ...readOnly])
  const seen = (worktree: string) => inWritable.within(worktree) || inPrivateHome(worktree, layout, bound)
  const guards = [
    ...git.flatMap((entry) => entry.guards),
    ...unseenWorktrees(repos, seen),
    ...folderSettingsGuards(workDirs),
  ]
  const homeTools = layout.rw === undefined ? [] : toolchains.filter(shown)
  return { writable, readOnly, homeTools, guards: [...new Set(guards)] }
}

type Trust = Pick<SandboxLayout, 'cwd' | 'dirs' | 'homeAccess' | 'worktreeRoot' | 'movedFrom'>

/**
 * The checkout whose Claude Code state a task directory shares. Without home access one outside
 * the task's folders counts only for a worktree Seti made: the agent writes its other `.git`
 * pointers itself, and could aim one at a repository of the user's.
 */
export function checkoutOf(dir: string, layout: Trust): string | null {
  const root = canonicalRoot(dir)
  if (root === null || layout.homeAccess === true || withinFolder(dir, layout.worktreeRoot)) {
    return root
  }
  if (inMovedWorktree(dir, repoTop(dir)?.git.common ?? '', layout.movedFrom)) {
    return root
  }
  return [layout.cwd, ...layout.dirs].some((work) => withinFolder(root, work)) ? root : null
}

/**
 * The auto memory folders of the main checkouts behind the task's directories, which every
 * session of those repositories shares; a sandboxed agent reads them but keeps its memory in its
 * own project folder. Without home access a checkout outside the task's folders counts only for
 * a worktree Seti made.
 */
export function memoryDirs(layout: Trust): string[] {
  const own = projectSlug(layout.cwd)
  const slugs = [layout.cwd, ...layout.dirs]
    .flatMap((dir) => {
      const root = checkoutOf(dir, layout)
      return root === null ? [] : [projectSlug(root)]
    })
    .filter((slug) => slug !== own)
  return [...new Set(slugs)].map((slug) => path.join('projects', slug, 'memory'))
}

/** Claude Code's configuration, this directory's sessions and the checkpoints of the session. */
function claudeMounts(layout: SandboxLayout): Mount[] {
  const inside = path.join(homeInside(layout), '.claude')
  const mounts: Mount[] = CLAUDE_CONFIG.filter((entry) => exists(path.join(layout.claudeHome, entry))).map((entry) => ({
    kind: 'ro-bind',
    src: path.join(layout.claudeHome, entry),
    dest: path.join(inside, entry),
  }))
  if (exists(path.join(layout.claudeHome, 'plugins'))) {
    const data = path.join(layout.taskDir, 'plugin-data')
    fs.mkdirSync(data, { recursive: true })
    // bwrap cannot make the mount point inside the read-only plugins mount, so it must exist
    fs.mkdirSync(path.join(layout.claudeHome, 'plugins', 'data'), { recursive: true, mode: 0o700 })
    mounts.push({ kind: 'bind', src: data, dest: path.join(inside, 'plugins', 'data') })
  }
  const project = path.join('projects', projectSlug(layout.cwd))
  fs.mkdirSync(path.join(layout.claudeHome, project), { recursive: true, mode: 0o700 })
  mounts.push({ kind: 'bind', src: path.join(layout.claudeHome, project), dest: path.join(inside, project) })
  for (const memory of memoryDirs(layout)) {
    fs.mkdirSync(path.join(layout.claudeHome, memory), { recursive: true, mode: 0o700 })
    mounts.push({ kind: 'ro-bind', src: path.join(layout.claudeHome, memory), dest: path.join(inside, memory) })
  }
  const history = layout.sessionId === null ? null : path.join('file-history', layout.sessionId)
  if (history !== null && exists(path.join(layout.claudeHome, history))) {
    mounts.push({ kind: 'bind', src: path.join(layout.claudeHome, history), dest: path.join(inside, history) })
  }
  return [...mounts, ...shellStartupLocks(layout)]
}

const byDest = (a: Mount, b: Mount) => a.dest.localeCompare(b.dest, 'en')

/** Hidden paths, Seti's and Claude's homes and the agents root under a mounted folder, covered. */
function masks(layout: SandboxLayout, mounted: readonly string[]): Mount[] {
  const shown = folderIndex(mounted)
  return [...layout.hidden, layout.setiHome, layout.claudeHome, layout.agents.root]
    .filter((secret) => shown.beneath(secret))
    .flatMap((secret): Mount[] => {
      const stat = fs.statSync(secret, { throwIfNoEntry: false })
      if (stat === undefined) {
        return []
      }
      return [{ kind: stat.isDirectory() ? 'tmpfs' : 'mask', dest: secret }]
    })
}

/** Codex's or Gemini CLI's locked settings, or Claude Code's state unless the session is bare. */
function runtimeMounts(layout: SandboxLayout): Mount[] {
  if (layout.codex === true) {
    return codexLocks(layout)
  }
  if (layout.gemini === true) {
    return geminiLocks(layout)
  }
  return layout.maintenance?.bare === true ? [] : claudeMounts(layout)
}

const maintenanceMemory = (layout: SandboxLayout) => path.join('projects', projectSlug(layout.cwd), 'memory')

/** The user's mounts as a maintenance session gets them, or as they are for any other. */
function maintained(user: Mount[], layout: SandboxLayout): Mount[] {
  if (layout.maintenance === undefined) {
    return user
  }
  if (layout.maintenance.bare === true) {
    return readOnlyWork(user, { memory: null, writable: layout.maintenance.writable }, layout.hidden)
  }
  const memory = maintenanceMemory(layout)
  const own = { src: path.join(layout.claudeHome, memory), dest: path.join(homeInside(layout), '.claude', memory) }
  return readOnlyWork(user, { memory: own, writable: layout.maintenance.writable }, layout.hidden)
}

/** What a sandbox's mounts take from the host's disk; reading it is the slow part of a start. */
export interface HostView extends HostBinds {
  system: Mount[]
  runtime: Mount[]
  masks: Mount[]
  /** A moved agent's links at its old paths (sandbox-moved.ts); none for any other. */
  moved?: Mount[]
  /** On Host network, the resolver file under `/run` (sandbox-resolver.ts); none otherwise. */
  resolver?: Mount[]
  /** A Claude Code agent's local plugin marketplaces at the paths Claude Code recorded. */
  plugins?: Mount[]
}

/** The links that keep a moved agent's old paths resolving inside its sandbox. */
function movedOf(layout: SandboxLayout, binds: HostBinds): Mount[] {
  const { rw, movedFrom } = layout
  if (rw === undefined || movedFrom === undefined) {
    return []
  }
  const mounted = [...binds.writable, ...binds.readOnly, ...binds.guards]
  return movedLinks({ home: layout.home, rw, workspace: layout.workspace ?? null, movedFrom }, mounted)
}

/**
 * Reads what a sandbox's mounts need from the host and makes the covers and folders they mount
 * on. It touches the disk throughout, so the server runs it in a worker (`sandbox-view.ts`).
 */
export function hostView(layout: SandboxLayout): HostView {
  const binds = hostBinds(layout)
  if (layout.maintenance !== undefined && layout.maintenance.bare !== true) {
    fs.mkdirSync(path.join(layout.claudeHome, maintenanceMemory(layout)), { recursive: true, mode: 0o700 })
  }
  return {
    ...binds,
    system: systemMounts(),
    runtime: [...runtimeMounts(layout), ...pathLocks(layout)],
    masks: masks(layout, [...binds.writable, ...binds.readOnly]),
    moved: movedOf(layout, binds),
    resolver: resolverMounts(layout.network),
    plugins: pluginMounts(layout, [...binds.writable, ...binds.readOnly]),
  }
}

/** Programs to run that the sandbox would not show otherwise, mounted read-only on their own. */
function programFiles(layout: SandboxLayout, view: HostView, programs: readonly string[]): string[] {
  const secrets = secretIndex(layout)
  const writable = folderIndex(view.writable)
  return programs.filter((file) => !isSystem(file) && !secrets.within(file) && !writable.within(file))
}

/** Every mount destination and each folder above one. */
function occupied(mounts: readonly Mount[]): Set<string> {
  const taken = new Set<string>()
  for (const { dest } of mounts) {
    for (let at = dest; !taken.has(at) && at !== path.dirname(at); at = path.dirname(at)) {
      taken.add(at)
    }
  }
  return taken
}

/**
 * Every mount of a task's sandbox, in the order bwrap applies them: the system read-only, a
 * private home and /tmp, the task's directories and caches, then covers for what must not
 * change or show, and last the proxy socket and CA. It reads no disk: `view` holds what the host
 * has, and each of `programs` is an absolute path that exists. A moved agent's link never sits at
 * or above another mount's destination, since bwrap cannot make a mount point through a link.
 */
export function sandboxMounts(layout: SandboxLayout, view: HostView, programs: readonly string[] = []): Mount[] {
  const mounts = assembled(layout, view, programs, [])
  const taken = occupied(mounts)
  const links = (view.moved ?? []).filter((link) => !taken.has(link.dest))
  return links.length === 0 ? mounts : assembled(layout, view, programs, links)
}

function assembled(layout: SandboxLayout, view: HostView, programs: readonly string[], links: Mount[]): Mount[] {
  const workspace = layout.workspace ?? null
  const user: Mount[] = [
    ...view.writable.map((dir): Mount => ({ kind: 'bind', src: dir, dest: dir })),
    ...(workspace === null ? [] : [{ kind: 'bind', src: workspace, dest: workspace } satisfies Mount]),
    ...[...view.readOnly, ...programFiles(layout, view, programs)].map((dir): Mount => ({
      kind: 'ro-bind',
      src: dir,
      dest: dir,
    })),
    ...view.homeTools.map((src): Mount => ({ kind: 'ro-bind', src, dest: inHomeInside(layout, src) })),
    ...(view.plugins ?? []),
    ...view.runtime,
    ...links,
  ]
  const unique = [...new Map(maintained(user, layout).map((mount) => [mount.dest, mount])).values()].sort(byDest)
  const ca: Mount[] = [
    { kind: 'ro-bind', src: layout.caDir, dest: SANDBOX_CA },
    { kind: 'ro-bind', src: path.join(layout.taskDir, 'run'), dest: SANDBOX_RUN },
    ...(view.resolver ?? []),
  ]
  if (layout.systemBundle !== null) {
    ca.push({ kind: 'ro-bind', src: path.join(layout.caDir, 'bundle.pem'), dest: layout.systemBundle })
  }
  if (layout.browserDb !== null) {
    ca.push({ kind: 'bind', src: layout.browserDb, dest: path.join(homeInside(layout), '.pki', 'nssdb') })
  }
  if (layout.ssh !== undefined && layout.ssh !== null) {
    ca.push(...sshMounts(layout, layout.ssh))
  }
  const rest = [
    ...unique,
    ...view.guards.map((file): Mount => ({ kind: 'ro-bind', src: file, dest: file })),
    ...view.masks,
    ...ca,
  ]
  return [...view.system, ...privateMounts(layout, !rest.some((mount) => withinFolder(mount.dest, '/tmp'))), ...rest]
}
