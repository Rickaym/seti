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
