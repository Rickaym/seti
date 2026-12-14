import { z } from 'zod'
import type { DiffRow } from './line-diff.js'
import { modHash } from './mod-admin.js'

const KB = 1024

/** One file a waiting version changes, with its size in bytes before and after; null where absent. */
export interface ModUpdateFile {
  path: string
  /** Null for a file the new version adds. */
  before: number | null
  /** Null for a file the new version removes. */
  after: number | null
}

/** How much of a file's change Seti sends to the browser. */
export const MOD_DIFF_LIMITS = {
  /** A longer line is broken after each ; { or } and then every this many characters. */
  lineChars: 400,
  /** The most rows a diff sends, folded runs of unchanged lines included. */
  rows: 3000,
  /** The most text a diff sends. */
  bytes: 256 * KB,
  /** Unchanged lines shown around each change. */
  context: 3,
} as const

/** Which waiting version the user reads, by the package hash the card showed. */
export const modUpdateQuery = z.strictObject({ hash: modHash })

export const modDiffQuery = z.strictObject({ hash: modHash, path: z.string().min(1).max(512) })

/** The answer when the waiting version is no longer the one the user saw. */
export const MOD_UPDATE_CHANGED = 'A newer version is waiting now; review it again before you decide'

/** The answer when no version waits any more. */
export const MOD_UPDATE_GONE = 'That update is no longer pending'

interface ModFileDiffBase {
  path: string
  before: number | null
  after: number | null
}

/** One changed file of a waiting version, from the stored versions Seti hashed. */
export type ModFileDiff =
  | (ModFileDiffBase & {
      kind: 'text'
      rows: DiffRow[]
      /** Hidden or direction-changing characters in the file, each shown as <U+XXXX>. */
      hidden: number
      /** Whether lines over the limit were broken into several rows. */
      broken: boolean
    })
  | (ModFileDiffBase & { kind: 'binary'; before_sha256: string | null; after_sha256: string | null })
  | (ModFileDiffBase & { kind: 'too_large'; changed_bytes: number })

/** The waiting version's changelog, the author's own words; null when it has none. */
export interface ModUpdateChangelog {
  text: string | null
  /** Hidden or direction-changing characters, each shown as <U+XXXX>. */
  hidden: number
}
