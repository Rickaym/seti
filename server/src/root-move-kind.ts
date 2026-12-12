import { ROOT_MOVE_TRAITS, type RootMoveShape, type RootMoveTrait, type Task } from '@seti/shared'
import { scratchDirOf } from './owned-dirs.js'
import { within } from './path-within.js'
import { auditEvents } from './store/audit.js'
import type { RootMoveRow } from './store/root-moves.js'

/** The kind every trait-free move has: the only kind the nightly sweep moves. */
export const SWEPT_KIND: RootMoveTrait = 'sandboxed scratch'

/** What the kind of a move is read from: the agent's plan, before any change. */
interface KindOf {
  shape: RootMoveShape | null
  work: { from: string } | null
  sandboxed: boolean
  /** A project folder that moves holds a session that began in another folder. */
  relocated: boolean
  /** The agent has its own Docker engine, whose storage moves with its home. */
  docker: boolean
}

/** Whether the user ever took the agent's home folders out of its sandbox, by the audit log. */
async function hadHomeAccess(taskId: string): Promise<boolean> {
  const changes = await auditEvents.ofSubject('task.access_changed', taskId)
  return changes.some((event) => event.detail.home_access === false)
}

/**
 * The working folder is the one Seti made, found the way moves found it before worktrees and
 * nested folders moved: the working directory itself or an extra folder, right in the scratch
 * root.
 */
const foundBefore = (task: Task, work: { from: string }) => scratchDirOf(task) === work.from

function shapeTraits(task: Task, plan: KindOf): RootMoveTrait[] {
  if (plan.shape === 'worktree') {
    return ['linked worktree']
  }
  const { work } = plan
  if (work === null) {
    return ['extra folder']
  }
  if (foundBefore(task, work)) {
    return []
  }
  return within(task.cwd, work.from) ? ['nested cwd'] : ['extra folder']
}

/**
 * The kind of the agent's move: its traits in a fixed order joined by ` + `, or `sandboxed
 * scratch` for an agent with none, which the moves before kinds were recorded all were.
 */
export async function moveKind(task: Task, plan: KindOf): Promise<string> {
  const traits = new Set<RootMoveTrait>(shapeTraits(task, plan))
  const flags: [boolean, RootMoveTrait][] = [
    [plan.relocated, 'relocated session'],
    [!plan.sandboxed, 'unsandboxed'],
    [await hadHomeAccess(task.id), 'former home access'],
    [plan.docker, 'own Docker'],
  ]
  flags.filter(([on]) => on).forEach(([, trait]) => traits.add(trait))
  const kind = ROOT_MOVE_TRAITS.filter((trait) => traits.has(trait)).join(' + ')
  return kind === '' ? SWEPT_KIND : kind
}

/** The kinds a move made since kinds were recorded vouches for: it is done and passed verify. */
export function verifiedKinds(rows: readonly RootMoveRow[]): Set<string> {
  return new Set(
    rows.flatMap((row) => {
      const kind = row.record?.kind
      return row.state === 'moved' && row.verified_at !== null && typeof kind === 'string' ? [kind] : []
    }),
  )
}
