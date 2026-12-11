import { z } from 'zod'

/** Changed files one changes list holds at most; more set `truncated`. */
export const CHANGES_FILES_MAX = 500

/** A file's diff above this many lines or bytes shows as too large instead. */
export const CHANGE_DIFF_LINES_MAX = 3000
export const CHANGE_DIFF_BYTES_MAX = 256 * 1024

export const CHANGE_STATUSES = ['added', 'modified', 'deleted', 'renamed'] as const
export type ChangeStatus = (typeof CHANGE_STATUSES)[number]

/** A repository the agent works in: one of its folders, or a clone right inside one. */
export interface ChangeClone {
  /** The Files root id, then `:` and the folder's name for a clone inside that root. */
  id: string
  label: string
  /** As the agent names it. */
  path: string
}

export interface ChangedFile {
  /** Relative to the clone, with forward slashes. */
  path: string
  /** The path before a rename, else null. */
  old_path: string | null
  status: ChangeStatus
  /** Lines added and removed; null for a binary file or a new file too large to count. */
  added: number | null
  removed: number | null
}

/** What one clone changed against a base branch, uncommitted and new files included. */
export interface CloneChanges {
  clone: string
  /** The checked-out branch, or null when detached. */
  branch: string | null
  /** The branch compared against, from `bases`; null without one, which compares to the last commit. */
  base: string | null
  /** Branches the user may compare against, the default first. */
  bases: string[]
  files: ChangedFile[]
  added: number
  removed: number
  /** More than CHANGES_FILES_MAX files changed; the first by path were kept. */
  truncated: boolean
}

export interface AgentChanges {
  clones: ChangeClone[]
  /** The chosen clone's changes, or null when the agent works in no repository. */
  changes: CloneChanges | null
}

export interface ChangeLine {
  kind: 'same' | 'add' | 'del'
  /** The line's number before and after the change; null on the side that lacks it. */
  old: number | null
  new: number | null
  text: string
}

export interface ChangeHunk {
  /** The hunk's ranges, such as `@@ -18,9 +18,16 @@`. */
  header: string
  lines: ChangeLine[]
}

/** One file's diff against the base, or why it shows none. */
export interface FileChange {
  path: string
  status: ChangeStatus
  binary: boolean
  /** Over CHANGE_DIFF_LINES_MAX lines or CHANGE_DIFF_BYTES_MAX bytes; hunks are left out. */
  too_large: boolean
  hunks: ChangeHunk[]
}

const name = z.string().min(1).max(512)

export const changesQuery = z.object({
  clone: name.optional(),
  base: name.optional(),
})
export type ChangesQuery = z.output<typeof changesQuery>

export const fileChangeQuery = changesQuery.extend({
  path: z.string().min(1).max(4096),
  old_path: z.string().min(1).max(4096).optional(),
})
export type FileChangeQuery = z.output<typeof fileChangeQuery>
