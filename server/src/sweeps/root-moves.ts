import { nightlyMove, planRootMove } from '../root-move-plan.js'
import { moveIntoRoot } from '../root-move.js'
import { rootMoves, type RootMoveRow } from '../store/root-moves.js'
import { sweptAgents } from './clone-places.js'

/** `root_moves`: agents a night moves once a moved agent carried on its session after its move. */
export const MOVES_PER_NIGHT = 3

/**
 * How many agents may move tonight, staged by evidence: none while a move is cut off, after a
 * move that could not be taken back, or after a moved agent did not carry on its session; one in
 * all until a moved agent ran a turn that carried on its session; then `root_moves` a night.
 */
export function movesAllowed(all: readonly RootMoveRow[]): number {
  const rows = all.filter((row) => row.state !== 'undone')
  if (
    rows.some(
      (row) => row.state === 'stuck' || row.state === 'moving' || row.state === 'undoing' || row.resumed === false,
    )
  ) {
    return 0
  }
  if (rows.some((row) => row.resumed === true)) {
    return MOVES_PER_NIGHT
  }
  return rows.length === 0 ? 1 : 0
}

export interface RootMoveNight {
  deadline: number
  now?: () => number
}

/**
 * Moves idle agents of the older layout into their roots at the nightly sweep, as many as
 * movesAllowed lets, the most recently active first. The first agent to move must have a session
 * to carry on, so that its first turn after the move proves or disproves the move. An agent whose
 * move the operator took back stays where it is. Only a sandboxed agent whose working folder is
 * the one Seti made moves here; a worktree or an agent outside the sandbox moves only by the
 * operator's hand. Returns the ids of the agents moved.
 */
export async function moveIdleAgents(night: RootMoveNight): Promise<string[]> {
  const now = night.now ?? Date.now
  const rows = await rootMoves.all()
  const allowed = movesAllowed(rows)
  if (allowed === 0) {
    return []
  }
  const first = rows.every((row) => row.state === 'undone')
  const recorded = new Set(rows.map((row) => row.task_id))
  const candidates = (await sweptAgents()).filter(
    (task) => task.root === null && !recorded.has(task.id) && (!first || task.session_id !== null),
  )
  const moved: string[] = []
  for (const task of candidates) {
    if (moved.length >= allowed || now() >= night.deadline) {
      break
    }
    const { plan, refusal } = await planRootMove(task, now())
    if (refusal === null && plan !== null && nightlyMove(plan) && (await moveIntoRoot(task.id)).moved) {
      moved.push(task.id)
    }
  }
  return moved
}
