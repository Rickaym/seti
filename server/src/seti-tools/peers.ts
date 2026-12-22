import { displayStatus, needsYou, prStates, type Task } from '@seti/shared'
import { awaitTurnEnd } from '../agent-waits.js'
import { tasks } from '../db.js'
import { isRunning, sessionState } from '../runner.js'
import { prWatch } from '../store/pr-watch.js'
import { teamMembers, type MemberRow } from '../store/team.js'
import { ensureMember } from '../team.js'
import { roleLabels } from '../workspace/members.js'
import { liveTask, taskRef } from './refs.js'
import { done, notSelf, setiTool, ToolRefusal } from './tool.js'

/** The seti tool that waits for another agent's turn, open below Full toward group chat members. */
export const AWAIT_TOOL = 'await_agent'

const OUTSIDE_CHAT = 'You are not in the group chat, so Seti shows you no other agent.'
const NO_PEER = 'No agent in the group chat matches; name one by its @handle from list_agent_status.'

/** Every unarchived agent is in the group chat under its @handle; an archived one has left it. */
function refuseOutsideChat(caller: Pick<Task, 'archived_at'>): void {
  if (caller.archived_at !== null) {
    throw new ToolRefusal(OUTSIDE_CHAT)
  }
}

/** The task id an @handle names, or the reference itself when no member holds that handle. */
async function byHandle(ref: string): Promise<string> {
  const handle = ref.trim().replace(/^@/, '').toLowerCase()
  const [member] = handle === '' ? [] : await teamMembers.byHandles([handle])
  return member?.task_id ?? ref
}

const words = (text: string) => text.toLowerCase().trim().replace(/\s+/g, ' ')

/**
 * The agent an await below Seti control Full names, by @handle, exact title or id: one unarchived
 * agent, which the caller must be too. Anything else gets one refusal that names no agent.
 */
export async function peerTarget(caller: Task, ref: unknown): Promise<Task> {
  refuseOutsideChat(caller)
  const wanted = typeof ref === 'string' ? ref : ''
  const id = await byHandle(wanted)
  const found = (await tasks.list()).filter((task) => task.id === id || words(task.title) === words(wanted))
  const [task] = found
  if (task === undefined || found.length > 1) {
    throw new ToolRefusal(NO_PEER)
  }
  return task
}

/** What another agent is doing, by its own reason when it waits: a usage limit or room on disk. */
function waitOf(task: Task) {
  if (task.limit_wait !== null) {
    return { waiting_for: 'usage limit', continues_at: task.limit_wait.continues_at }
  }
  if (task.disk_wait !== null) {
    return { waiting_for: task.disk_wait.resource === 'disk' ? 'disk space' : 'memory' }
  }
  return {}
}

/** One agent's status as other agents see it; a muted agent's status line stays its own. */
function peerStatus(
  task: Task,
  status: ReturnType<typeof displayStatus>,
  member: Pick<MemberRow, 'handle' | 'muted'>,
  role: string | undefined,
) {
  return {
    handle: `@${member.handle}`,
    name: task.title,
    ...(role === undefined ? {} : { role }),
    status,
    ...(needsYou(status) ? { needs_user: true } : {}),
    ...waitOf(task),
    ...(task.status_line === null || member.muted ? {} : { status_line: task.status_line }),
    since: task.updated_at,
  }
}

const listAgentStatus = setiTool({
  name: 'list_agent_status',
  alwaysLoad: true,
  description:
    "See what the other agents in the group chat are doing: each one's @handle, name, role, status " +
    '(idle, running, complete, asking, blocked, waiting, error, interrupted or stopped), needs_user ' +
    'when it waits on the user, what a waiting one waits for, its own status line and since when. ' +
    'Check before you message an agent: a running or waiting one hears you later, and await_agent ' +
    'tells you when its turn ends.',
  input: {},
  run: async (_args, ctx) => {
    refuseOutsideChat(ctx.caller)
    const [live, members, roles, prs] = await Promise.all([
      tasks.list(),
      teamMembers.list(),
      roleLabels(),
      prWatch.allTaskStates(),
    ])
    const handles = new Map(members.map((member) => [member.task_id, member]))
    const peers = live.filter((task) => task.id !== ctx.caller.id)
    return Promise.all(
      peers.map(async (task) => {
        const status = displayStatus(task, prStates(prs.get(task.id) ?? {}), sessionState(task.id).background)
        return peerStatus(task, status, handles.get(task.id) ?? (await ensureMember(task)), roles.get(task.id))
      }),
    )
  },
})

const awaitAgent = setiTool({
  name: AWAIT_TOOL,
  alwaysLoad: true,
  description:
    "Hear back when another agent's current turn ends, or its next one while it is idle: Seti sends you " +
    'an update with its name, how the turn ended and its final message, as it does for PR updates. It ' +
    'does not block: keep working or end your turn. One-shot; you can wait on several agents at once, ' +
    'and archiving either agent cancels the wait. Name it by id, title or @handle. Below Seti control ' +
    'Full: any agent in the group chat by @handle, exact title or id, and unless you started it you ' +
    'get only the first line of its final message, or nothing of a muted one.',
  input: { task: taskRef },
  run: async ({ task: ref }, ctx) => {
    const task = await liveTask(await byHandle(ref))
    notSelf(ctx, task, 'wait for')
    await awaitTurnEnd(task)
    const which = isRunning(task.id) ? 'its current turn' : 'its next turn'
    return done(`Seti will send you an update when ${task.title} ends ${which}.`)
  },
})

/** Tools every agent gets at any Seti control level: the status and turns of the others. */
export const PEER_TOOLS = [listAgentStatus, awaitAgent]
