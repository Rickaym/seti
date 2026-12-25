import {
  type ChangeRequest,
  clip,
  describeChange,
  type PermissionRequest,
  plainAsk,
  type Question,
  timesOutSoon,
} from '@seti/shared'
import { awayNow } from './away-answers.js'
import { inBackground } from './background.js'
import { tasks } from './db.js'
import { callWaitsOn } from './question-calls.js'
import { changeRequests } from './store/change-requests.js'
import { permissionRequests } from './store/permissions.js'
import { questions } from './store/questions.js'
import { restartCuts } from './store/restart.js'
import { onAnyTaskEvent, publish } from './task-events.js'

const LINE_CHARS = 120

/** Why an agent waits on the user besides a permission request; the order is their priority. */
const STALL_SOURCES = ['move', 'mcp', 'silent'] as const
export type StallSource = (typeof STALL_SOURCES)[number]

/** Each task's stalls by source, held in memory: a restart ends the sessions they come from. */
const stalls = new Map<string, Map<StallSource, string>>()

/** The reason line of the oldest pending request: how many more wait, and a timeout that is near. */
function permissionLine(pending: readonly PermissionRequest[]): string | null {
  const [first] = pending
  if (first === undefined) {
    return null
  }
  const what = first.tool_name === 'ExitPlanMode' ? 'Asks to approve its plan' : `Asks to use ${first.tool_name}`
  const said = first.description ?? first.summary
  const used = said === '' || first.tool_name === 'ExitPlanMode' ? what : `${what}: ${said}`
  const asked = first.plain === null ? used : `Asks to ${plainAsk(first.plain)}`
  const line = first.kind === 'repeat' ? (first.reason ?? asked) : asked
  const more = pending.length > 1 ? ` (+${String(pending.length - 1)} more)` : ''
  const soon = timesOutSoon(first) ? ', times out soon' : ''
  return `${clip(line, LINE_CHARS)}${more}${soon}`
}

const QUESTION_LINE = /^Asks (a question|\d+ questions): /

/** Whether a reason line comes from open questions, as questionLine writes it. */
export const isQuestionLine = (line: string | null): boolean => line !== null && QUESTION_LINE.test(line)

/** The reason line of the agent's open questions, with the first one's text. */
function questionLine(open: readonly Question[]): string | null {
  const [first] = open
  if (first === undefined) {
    return null
  }
  const count = open.length === 1 ? 'Asks a question' : `Asks ${String(open.length)} questions`
  return clip(`${count}: ${questionWhat(first).replace(/\s+/g, ' ')}`, LINE_CHARS)
}

/** What a question asks in a few words: a secret by its name, and a new value with the reason. */
function questionWhat(question: Question): string {
  if (question.kind !== 'secret') {
    return question.prompt
  }
  const again = question.secret?.reason
  return again === undefined
    ? `the secret ${question.header}, ${question.prompt}`
    : `a new value of the secret ${question.header}, ${again}`
}

/** The reason line of the oldest change the agent asked for, with how many more wait. */
function changeLine(pending: readonly ChangeRequest[]): string | null {
  const [first] = pending
  if (first === undefined) {
    return null
  }
  const line = clip(`Asks for ${describeChange(first.change, first.existing)}`, LINE_CHARS)
  const more = pending.length > 1 ? ` (+${String(pending.length - 1)} more)` : ''
  return `${line}${more}`
}

function stallLine(taskId: string): string | null {
  const own = stalls.get(taskId)
  const source = STALL_SOURCES.find((name) => own?.has(name) === true)
  return source === undefined ? null : (own?.get(source) ?? null)
}

/** A question group behind a reason line. */
interface ReasonGroup {
  id: string
}

/** The question groups behind each task's reason line at its last refresh, none for another cause. */
const reasons = new Map<string, readonly ReasonGroup[]>()

/** The question groups the task's reason line comes from; undefined before its first refresh here. */
export const reasonGroupsOf = (taskId: string): readonly ReasonGroup[] | undefined => reasons.get(taskId)

const groupsOf = (asked: readonly Question[]): ReasonGroup[] =>
  [...new Set(asked.map((question) => question.group_id))].map((id) => ({ id }))

/**
 * Whether the agent's turn goes on by itself: it runs, waits for its usage limit, disk space or
 * memory, or was cut off by a restart that resumes it.
 */
async function goesOn(taskId: string): Promise<boolean> {
  const status = await tasks.status(taskId)
  return (
    status === 'running' || status === 'waiting' || (status === 'interrupted' && (await restartCuts.queued(taskId)))
  )
}

/**
 * The open questions that hold the agent: those a call waits on, and every one once its turn has
 * ended and will not go on by itself, since it then cannot go on without the answers.
 */
async function blockingQuestions(taskId: string): Promise<Question[]> {
  const open = await questions.openList(taskId)
  if (open.length === 0 || !(await goesOn(taskId))) {
    return open
  }
  return open.filter(callWaitsOn)
}

/** Each task's refreshes in order, so an older reason line never lands after a newer one. */
const refreshing = new Map<string, Promise<string | null>>()

async function refresh(taskId: string): Promise<string | null> {
  const permission = permissionLine(await permissionRequests.pending(taskId))
  const asked = permission === null ? await blockingQuestions(taskId) : []
  const blocked =
    permission ??
    questionLine(asked) ??
    ((await awayNow()) === null ? changeLine(await changeRequests.pending(taskId)) : null) ??
    (await restartCuts.held(taskId)) ??
    stallLine(taskId)
  reasons.set(taskId, groupsOf(asked))
  if (await tasks.setBlocked(taskId, blocked)) {
    publish(taskId, { type: 'blocked', blocked })
  }
  return blocked
}

/**
 * Sets the task's reason line from what it waits on: a permission request first, then the open
 * questions that hold it, then a change the agent asked for unless Away shelves it, then restarts
 * that keep cutting it off, else a stall.
 * A change tells the task's views, and a new reason pushes a needs-you notification.
 */
export async function refreshBlocked(taskId: string): Promise<string | null> {
  const next = (refreshing.get(taskId) ?? Promise.resolve(null)).catch(() => null).then(async () => refresh(taskId))
  refreshing.set(taskId, next)
  try {
    return await next
  } finally {
    if (refreshing.get(taskId) === next) {
      refreshing.delete(taskId)
    }
  }
}

/** Records why the task waits on the user, or that it no longer does for that source. */
export async function setStall(taskId: string, source: StallSource, reason: string | null): Promise<void> {
  const own = stalls.get(taskId) ?? new Map<StallSource, string>()
  if ((own.get(source) ?? null) === reason) {
    return
  }
  if (reason === null) {
    own.delete(source)
  } else {
    own.set(source, clip(reason, LINE_CHARS))
  }
  if (own.size === 0) {
    stalls.delete(taskId)
  } else {
    stalls.set(taskId, own)
  }
  await refreshBlocked(taskId)
}

/** The tasks with a stall from the source, such as for the watchdog to clear. */
export const stalledBy = (source: StallSource): string[] =>
  [...stalls].filter(([, own]) => own.has(source)).map(([taskId]) => taskId)

/** Clears the source's stall on every task, as a sign-in does for MCP servers. */
export async function clearStalls(source: StallSource): Promise<void> {
  for (const taskId of stalledBy(source)) {
    await setStall(taskId, source, null)
  }
}

/**
 * A turn's start and end decide whether its open questions hold it, so both refresh the reason
 * line. A new turn also tries again what an MCP sign-in held up, so that stall goes.
 */
export function refreshOnTurnChange(): void {
  onAnyTaskEvent((taskId, event) => {
    if (event.type !== 'status') {
      return
    }
    const signIn = event.status === 'running' && stalls.get(taskId)?.has('mcp') === true
    inBackground('stalls', async () => (signIn ? setStall(taskId, 'mcp', null) : refreshBlocked(taskId)))
  })
}
