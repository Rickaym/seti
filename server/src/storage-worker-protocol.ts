import type { FolderSize } from '@seti/shared'
import type { DockerProbe } from './docker-engine.js'
import type { Candidate } from './folder-scans.js'
import type { Look, UnusedAsk, UnusedList, UseKind } from './idle-walk.js'
import type { NestedIn } from './owned-dirs.js'
import type { SplitSpec, SplitWire } from './root-split.js'

/** What the storage worker can be asked to look into; every job only reads, the disk or Docker. */
export type StorageJob =
  | {
      kind: 'size'
      dir: string
      caps: { entries: number; ms: number }
      /** Entries between rests for a background walk; null walks without resting. */
      sliceEntries: number | null
      /** Folders directly in `dir` measured already, which the walk counts without entering. */
      known: readonly (readonly [string, FolderSize])[]
      /** Splits the walk as an agent's root is split; it then counts no `known` folder. */
      split?: SplitSpec
    }
  | { kind: 'scan'; roots: readonly string[] }
  | { kind: 'born'; dirs: readonly string[] }
  | { kind: 'repos'; dir: string }
  | { kind: 'candidates'; inside: NestedIn; from?: string }
  | { kind: 'unused'; ask: UnusedAsk }
  | { kind: 'look'; target: string }
  | { kind: 'used'; dirs: readonly string[]; use: UseKind }
  | { kind: 'docker'; socket: string; timeoutMs: number }

export type StorageJobKind = StorageJob['kind']

/** A walk as it crosses the process boundary: maps become entry lists. */
export interface WalkedWire {
  size: FolderSize
  children: [string, FolderSize][]
  split: SplitWire | null
  /** How long the walk worked, rests left out. */
  took_ms: number
}

/** A folder directly in one of the scanned roots, and when it or anything directly in it changed. */
export interface ScanEntry {
  root: string
  dir: string
  changed_ms: number
}

export interface StorageJobResults {
  size: WalkedWire
  scan: ScanEntry[]
  born: (number | null)[]
  repos: string[] | null
  candidates: { candidates: Candidate[]; capped: boolean }
  unused: UnusedList
  look: Look
  used: number[]
  docker: DockerProbe | null
}

export type ToWorker = { type: 'run'; id: number; job: StorageJob } | { type: 'cancel'; id: number }

export type FromWorker =
  | { type: 'start'; id: number }
  | { type: 'slice'; id: number; walked: WalkedWire }
  | { type: 'done'; id: number; result: unknown }
  | { type: 'failed'; id: number; error: string }
