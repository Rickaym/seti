/** One change of moving an agent of the older layout into its root, in the order it is made. */
export type RootMoveStep =
  | { kind: 'root' | 'mkdir'; path: string }
  | { kind: 'rename'; from: string; to: string }
  | { kind: 'link'; path: string; target: string }

/**
 * Where an agent of the older layout stands on its move into a root: it moves at a nightly sweep,
 * it waits for something that passes, such as a day without changes, or it stays where it is.
 */
export const ROOT_MOVE_STATES = ['ready', 'waiting', 'skipped'] as const
export type RootMoveState = (typeof ROOT_MOVE_STATES)[number]

/** A folder the operator's move would rename, where it goes, and its size as last walked. */
export interface RootMoveFolder {
  from: string
  to: string
  bytes: number
  /** The size is a floor: the walk stopped at its cap. */
  capped: boolean
}

/** Where one agent stands for the operator's move: moved, ready, waiting or skipped, and why. */
export interface RootMoveCheck {
  task_id: string
  title: string
  state: RootMoveState | 'moved' | 'undone' | 'stuck' | 'moving' | 'undoing'
  reason: string | null
  root: string
  cwd: string
  /** The runtime it runs on, such as claude. */
  runtime: string
  /** It runs in Seti's sandbox. */
  sandboxed: boolean
  /** Its Docker switch is on. */
  docker: boolean
  /** It works in a folder of its own that the move leaves where it is. */
  keeps_cwd: boolean
  /** Its move passed the operator's check. */
  verified: boolean
  /** The size of what its move renames, or of its root once moved; a floor when `capped`. */
  bytes: number
  capped: boolean
  /** Its working directory after the move; null unless it is ready or waiting. */
  cwd_after: string | null
  folders: RootMoveFolder[]
}

/** How the operator's move of one agent went; `failed` means it was tried and taken back. */
export interface RootMoveResult {
  moved: boolean
  reason: string | null
  failed: boolean
  changes: string[]
}

export interface RootUndoResult {
  undone: boolean
  reason: string | null
  changes: string[]
}

/** One check of a moved agent, with what it found wrong; null when it holds. */
export interface RootVerifyCheck {
  check: string
  problem: string | null
}

/** What a move would do for one agent, worked out without doing it. */
export interface RootMovePreview {
  state: RootMoveState
  /** Why it waits or stays; null when it is ready. */
  reason: string | null
  /** The steps it would take; empty when it stays. */
  steps: RootMoveStep[]
  /** Its working directory after the move; null when it stays. */
  cwd: string | null
}
