import {
  changeAsk,
  describeChange,
  REQUEST_ASK_LABELS,
  type ChangeRequest,
  type DigestedRequest,
  type ListedChange,
  type PendingRequests,
  type PermissionRequest,
  type RequestPlain,
  type TitledRequest,
} from '@seti/shared'
import { tasks } from './db.js'
import { requestDigest } from './ea-authority.js'
import { fromDelegate } from './ea-guard.js'
import { withReplacements } from './secret-again.js'
import { heldShares } from './share-follow.js'
import { changeRequests } from './store/change-requests.js'
import { knowledge } from './store/knowledge.js'
import { permissionRequests } from './store/permissions.js'
import { questions } from './store/questions.js'

async function titled<T extends { task_id: string }>(rows: readonly T[]): Promise<TitledRequest<T>[]> {
  const ids = [...new Set(rows.map((row) => row.task_id))]
  const titles = new Map(await Promise.all(ids.map(async (id) => [id, (await tasks.get(id))?.title ?? id] as const)))
  return rows.map((row) => ({ ...row, task_title: titles.get(row.task_id) ?? row.task_id }))
}

const digested = async (
  rows: readonly TitledRequest<PermissionRequest>[],
): Promise<DigestedRequest<PermissionRequest>[]> =>
  Promise.all(rows.map(async (row) => ({ ...row, digest: await requestDigest(row) })))

/**
 * A request as the EA, an agent or a mod reads it: without the message a reply answers, which
 * other people wrote and only the user's own views show.
 */
function forDelegate<T extends PermissionRequest>(request: T): T {
  return request.plain?.replying === undefined ? request : { ...request, plain: withoutReplying(request.plain) }
}

const withoutReplying = ({ replying: _replying, ...plain }: RequestPlain): RequestPlain => plain

const listed = (rows: readonly TitledRequest<ChangeRequest>[]): ListedChange[] =>
  rows.map((row) => ({
    ...row,
    label: REQUEST_ASK_LABELS[changeAsk(row)],
    summary: describeChange(row.change, row.existing),
  }))

/**
 * Every formal request that waits on the user, of all agents or of one: open questions, access
 * changes, tool calls and plans, the knowledge notes the agent proposed and its held shares.
 */
export async function pendingRequests(taskId?: string): Promise<PendingRequests> {
  const [open, access, permissions, notes, shares] = await Promise.all([
    questions.openList(taskId),
    changeRequests.allPending(new Date().toISOString()),
    permissionRequests.allPending(),
    knowledge.list('proposed'),
    heldShares(taskId),
  ])
  const mine = (id: string | null) => taskId === undefined || id === taskId
  return {
    questions: open,
    access: listed(await titled(access.filter((request) => mine(request.task_id)))),
    permissions: (await digested(await titled(permissions.filter((request) => mine(request.task_id))))).map((row) =>
      fromDelegate() ? forDelegate(row) : row,
    ),
    notes: notes.filter((note) => mine(note.proposer_task_id)).toReversed(),
    shares,
  }
}

/** The pending requests as the user's views and the EA read them, with what an ask again replaces. */
export async function userPendingRequests(taskId?: string): Promise<PendingRequests> {
  const pending = await pendingRequests(taskId)
  return { ...pending, questions: await withReplacements(pending.questions) }
}
