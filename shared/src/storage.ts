import { z } from 'zod'
import type { DiskHealth } from './disk.js'
import type { DockerUsage } from './docker.js'
import { fileListQuery } from './files.js'
import type { RootMovePreview } from './root-move.js'

/** Folders a reinstall, a build or the tool that made them makes again; rebuildable by name. */
export const REBUILDABLE_DIRS = [
  'node_modules',
  '.venv',
  'venv',
  '__pycache__',
  '.pytest_cache',
  '.mypy_cache',
  '.ruff_cache',
  '.tox',
  '.nox',
  '.next',
  '.nuxt',
  '.svelte-kit',
  '.turbo',
  '.parcel-cache',
  '.gradle',
  '.cache',
  '.pnpm-store',
  '.npm',
] as const

/**
 * Package caches in a rooted agent's home, relative to it, which the nightly sweep prunes. Go's
 * module cache is left out: its files are read-only, and `go clean -modcache` owns removing it.
 */
export const HOME_CACHES = [
  '.cache',
  '.npm',
  '.bun/install/cache',
  '.local/share/pnpm',
  '.cargo/registry',
  '.cargo/git',
  '.yarn/berry/cache',
  '.gradle/caches',
  '.m2/repository',
] as const

/** Above this an agent's root is over its soft quota: its next turn and Storage say so. */
export const ROOT_SOFT_QUOTA_BYTES = 25 * 1024 ** 3

/** Build outputs that can also be source, so they are rebuildable only where git ignores them. */
export const REBUILDABLE_IF_IGNORED = ['dist', 'build', 'target', 'coverage'] as const

/** The Files view's root id that shows every root as one tree, never the id of a real root. */
export const FILES_TREE_ROOT = 'tree'

/** A folder's size from a walk; `capped` when the walk has not finished or stopped at its limit. */
export interface FolderSize {
  bytes: number
  files: number
  /** The walk did not finish, so bytes and files are a floor: show them as "at least". */
  capped: boolean
  /** When the walk ended, or the oldest of a sum's walks; null for a file's own size. */
  measured_at: string | null
}

/** A repository's state at a glance, read without contacting its remotes. */
export interface GitBadge {
  /** Null on a detached HEAD. */
  branch: string | null
  /** Changed, staged and untracked files. */
  dirty: number
  /** Commits ahead of and behind the upstream; null without one. */
  ahead: number | null
  behind: number | null
}

/** One entry of a folder in the tree. */
export interface TreeEntry {
  name: string
  /** Relative to the root, with forward slashes. */
  path: string
  type: 'file' | 'dir'
  mtime: string
  /** A file's own size; a folder's from the last walk, null until one finished. */
  size: FolderSize | null
  git: GitBadge | null
  /** Dependencies, build output or caches a reinstall or build makes again. */
  rebuildable: boolean
}

export interface TreeListing {
  root: string
  path: string
  /** The listed folder's own size, null until a walk finished. */
  size: FolderSize | null
  entries: TreeEntry[]
  /** More entries than the listing returns; the first by name were kept. */
  truncated: boolean
  /** Some folder sizes are still being measured; ask again shortly. */
  measuring: boolean
}

/** One folder of the tree by root and path, with dot files and Seti's own files opted in or not. */
export const treeQuery = fileListQuery.omit({ sort: true })

export const AGENT_STORAGE_STATES = ['running', 'idle', 'archived'] as const
export type AgentStorageState = (typeof AGENT_STORAGE_STATES)[number]

/**
 * Where a folder of an agent comes from: its root, which holds every folder Seti made for it; one
 * Seti made for it in the older layout; a clone the agent made in the work root; or a checkout
 * the agent was given.
 */
export const STORAGE_FOLDER_KINDS = [
  'root',
  'scratch',
  'clone',
  'worktree',
  'workspace',
  'sandbox',
  'archive',
  'checkout',
] as const
export type StorageFolderKind = (typeof STORAGE_FOLDER_KINDS)[number]

export interface StorageFolder {
  kind: StorageFolderKind
  path: string
  size: FolderSize | null
  /** Seti made it for this agent or the agent made it in the work root, so Clean may work in it. */
  owned: boolean
}

/** A folder in an agent's root and its size, as one walk of the root counted it. */
export interface RootFolder {
  /** Relative to the root, such as rw/work/widget. */
  path: string
  bytes: number
}

/** An agent's root from one walk, hard links counted once inside it. */
export interface RootStorage {
  path: string
  /** Null until its first walk ended or left a floor. */
  size: FolderSize | null
  /** Caches in its home, its /tmp, and dependency and build folders by name; null until measured. */
  rebuildable_bytes: number | null
  /** Over ROOT_SOFT_QUOTA_BYTES as last measured. */
  over_quota: boolean
  /** Its biggest folders, largest first. */
  biggest: RootFolder[]
}

export interface AgentStorage {
  task_id: string
  title: string
  workspace_id: string
  state: AgentStorageState
  last_activity: string
  /** Null until every folder was measured once. */
  size: FolderSize | null
  /** What Clean would free; null until measured. */
  rebuildable_bytes: number | null
  folders: StorageFolder[]
  /** The agent's root; null for an agent in the older layout, which lists its folders. */
  root: RootStorage | null
  /** The day a moved root's grace ends: Clean leaves its /tmp and home until then; else null. */
  clean_kept_until: string | null
  /** For an agent in the older layout, what its move into a root would do; null with a root. */
  move: RootMovePreview | null
  /** What the nightly clean freed in its folders in the last 7 days. */
  nightly_freed_week_bytes: number
  /** Why the nightly clean leaves the agent out: its own switch or its workspace's; null when in. */
  nightly_out: 'agent' | 'workspace' | null
  /** The finished clones the last night's run kept in its folders, counted by why. */
  nightly_kept: { why: string; count: number }[]
  /** Its week-old clones only it can clear, oldest first, as the last sweep listed them. */
  stale_clones: StaleClone[]
  /** How many such clones it has; more than `stale_clones` names when the list is long. */
  stale_clone_count: number
}

/** A clone an agent keeps a week or more and alone can clear, by its path in the agent's root. */
export interface StaleClone {
  path: string
  /** Why it stays: "uncommitted changes", "3 unpushed commits", "no pull request" and the like. */
  kept: string
  born_at: string
}

export const ORPHAN_KINDS = ['folder', 'worktree_record'] as const
export type OrphanKind = (typeof ORPHAN_KINDS)[number]

/** A folder in one of Seti's roots no agent owns, or a worktree record whose folder is gone. */
export interface Orphan {
  path: string
  kind: OrphanKind
  /** The root it lies in, such as the work root; for a record, the agent it names. */
  where: string
  size: FolderSize | null
  modified_at: string | null
  /** Why removing orphans leaves it, such as unpushed commits; null when it goes. */
  kept: string | null
  /** Its check for unsaved work has not answered yet, so it stays for now. */
  checking: boolean
}

export const SCHEDULE_IDLE_DAYS = [7, 14, 30] as const
export type ScheduleIdleDays = (typeof SCHEDULE_IDLE_DAYS)[number]

/**
 * The automatic clean: off by default; when on, it cleans agents idle longer than `idle_days`.
 * `nightly`, its own switch, runs the nightly clean of agents' roots, rebuildable folders and
 * finished clones.
 */
export interface StorageSchedule {
  enabled: boolean
  idle_days: ScheduleIdleDays
  nightly: boolean
  last_run_at: string | null
  last_freed_bytes: number | null
}

export const STORAGE_SCHEDULE_DEFAULTS: StorageSchedule = {
  enabled: false,
  idle_days: 14,
  nightly: false,
  last_run_at: null,
  last_freed_bytes: null,
}

export const storageScheduleInput = z
  .object({
    enabled: z.boolean().optional(),
    idle_days: z
      .number()
      .int()
      .refine((days): days is ScheduleIdleDays => (SCHEDULE_IDLE_DAYS as readonly number[]).includes(days), {
        message: 'pick 7, 14 or 30 days',
      })
      .optional(),
    nightly: z.boolean().optional(),
  })
  .refine(
    (input) => input.enabled !== undefined || input.idle_days !== undefined || input.nightly !== undefined,
    'give enabled, idle_days, nightly or more',
  )
export type StorageScheduleInput = z.input<typeof storageScheduleInput>
export type StorageScheduleChange = z.output<typeof storageScheduleInput>

/** One agent's or one workspace's switch for the nightly clean. */
export const nightlyCleanToggle = z.strictObject({ on: z.boolean() })
export type NightlyCleanToggle = z.input<typeof nightlyCleanToggle>

export interface StorageOverview {
  /** The disks holding Seti's data, the agents' work and PostgreSQL, with their trend. */
  health: DiskHealth
  /** Every agent's folders, the orphans and the trash, as far as measured. */
  total_bytes: number
  /** Some of them are not measured to the end, so the total is a floor. */
  total_capped: boolean
  rebuildable_bytes: number
  /** What dreams moved into the trash, still restorable until it is purged. */
  trash_bytes: number
  /** What mods keep as documents, such as drawings, in Seti's database. */
  mod_documents_bytes: number
  /** What the nightly clean freed in the last 7 days, folders no agent owns included. */
  nightly_freed_week_bytes: number
  agents: AgentStorage[]
  orphans: Orphan[]
  /** Some sizes are still being measured; ask again shortly. */
  measuring: boolean
  /** Folders listed here whose size is not measured yet; each shows once its walk ends. */
  unmeasured: number
  schedule: StorageSchedule
  /** Docker's disk use when a daemon answers the Seti user; null when none does or before a read. */
  docker: DockerUsage | null
  /** The orphan removal running now or finished in the last few minutes; null when none. */
  removal: OrphanRemoval | null
}

/** A removal of orphans: it runs on the server, so it goes on when the page closes. */
export interface OrphanRemoval {
  total: number
  /** Orphans moved out of the list or refused so far; their bytes may still be being freed. */
  done: number
  /** Orphans deleted for good so far. */
  removed: number
  /** What the deleted folders measured last; a floor when `unsized` is more than nothing. */
  freed_bytes: number
  /** Removed folders that were never measured. */
  unsized: number
  refused: { path: string; reason: string }[]
  /** Named orphans not deleted or refused yet, which the list leaves out meanwhile. */
  pending: string[]
  started_at: string
  /** When the last folder was deleted or refused. */
  finished_at: string | null
}

/** One rebuildable folder Clean removes, inside one of the agent's own folders. */
export interface CleanTarget {
  /** Absolute; what a confirmed Clean names. */
  dir: string
  /** The agent folder it lies in, and its path there. */
  base: string
  path: string
  bytes: number | null
}

/** What Clean would remove now and why it would leave the rest. */
export interface CleanPlan {
  task_id: string
  title: string
  targets: CleanTarget[]
  bytes: number
  /** Why Clean cannot run now, such as the agent running; null when it can. */
  refused: string | null
  kept: { dir: string; reason: string }[]
  /** Some sizes are still being measured; ask again shortly. */
  measuring: boolean
  /** The day a moved root's grace ends: until then Clean leaves its /tmp and home; else null. */
  kept_until: string | null
}

const STORAGE_PATHS_MAX = 500

const pathList = z.array(z.string().min(1).max(4096)).min(1, 'pick at least one folder').max(STORAGE_PATHS_MAX)

/** Removal cannot be undone, so the caller names what it saw and says it means it. */
export const cleanInput = z.object({ dirs: pathList, confirm: z.literal(true, 'confirm the clean') })
export type CleanInput = z.input<typeof cleanInput>

/** Orphans one removal may name: a whole selection goes in one request. */
const ORPHANS_REMOVE_MAX = 2000

export const removeOrphansInput = z.object({
  paths: z.array(z.string().min(1).max(4096)).min(1, 'pick at least one folder').max(ORPHANS_REMOVE_MAX),
  confirm: z.literal(true, 'confirm the removal'),
})
export type RemoveOrphansInput = z.input<typeof removeOrphansInput>

export interface RemovalResult {
  removed: { path: string; bytes: number | null }[]
  refused: { path: string; reason: string }[]
  freed_bytes: number
}
