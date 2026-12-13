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

/**
 * What an agent's move carries into `rw/work`: the folder Seti made for it, which becomes
 * `rw/work` (its working directory may be a folder inside it), or a worktree Seti made, which
 * becomes a folder in `rw/work`.
 */
export const ROOT_MOVE_SHAPES = ['folder', 'worktree'] as const
export type RootMoveShape = (typeof ROOT_MOVE_SHAPES)[number]

/**
 * What sets one agent's move apart from another's, which one verified move of the same kind
 * vouches for: an agent with none of the other traits is a sandboxed scratch agent, the only
 * kind the nightly sweep moves; any other kind is joined from its traits, such as
 * `linked worktree + unsandboxed`.
 */
export const ROOT_MOVE_TRAITS = [
  'sandboxed scratch',
  'linked worktree',
  'nested cwd',
  'extra folder',
  'relocated session',
  'unsandboxed',
  'former home access',
  'own Docker',
] as const
export type RootMoveTrait = (typeof ROOT_MOVE_TRAITS)[number]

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
  /** What its move carries into `rw/work`; null when it has no plan. */
  shape: RootMoveShape | null
  /** Its kind of move, such as `nested cwd`; null with no plan or a move recorded before kinds. */
  kind: string | null
  /** A move of its kind was made and then passed verify, which `move-all` asks for. */
  kind_verified: boolean
  /** Its extra folders outside what moves, kept as they are and mounted by their paths. */
  kept_folders: string[]
  /** The top-level home folders its sandbox shows, which it loses with home access. */
  home_folders: string[]
  /**
   * Folders its recent sessions worked in outside its own, from the working directory each
   * transcript entry records; null unless the dry run was asked for detail.
   */
  outside_paths: string[] | null
  /** Per checkout, the worktrees git already lost before the move; null unless asked for detail. */
  lost_worktrees: { checkout: string; worktrees: string[] }[] | null
  /** One line per container and volume of its own Docker engine, with what the move does to it. */
  containers: string[]
  /** Why `move-all` leaves it to a move by hand whatever its kind; null when it does not. */
  held: string | null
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
  /** Why it did not apply, for a thing the move could not break; it passes. */
  note?: string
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
