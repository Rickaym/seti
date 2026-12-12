import type { AgentReach, Task } from '@seti/shared'
import { tasks } from './db.js'
import { reachLine, reachOffItems } from './reach-text.js'
import { reachOf } from './reach.js'

/** One record per task while a turn's context is built, shared by the sections that read it. */
const building = new Map<string, Promise<{ task: Task; reach: AgentReach } | null>>()

/** The task's reach for its prompt; sections built together read it once. */
export async function promptReach(taskId: string): Promise<{ task: Task; reach: AgentReach } | null> {
  const known = building.get(taskId)
  if (known !== undefined) {
    return known
  }
  const pending = (async () => {
    const task = await tasks.get(taskId)
    return task === undefined ? null : { task, reach: await reachOf(task, 7, false) }
  })()
  building.set(taskId, pending)
  const forget = () => {
    setTimeout(() => building.delete(taskId), 0)
  }
  pending.then(forget, forget)
  return pending
}

const HEAD = "Not available to you now, with Seti's reason and how to get it:"

/**
 * The prompt's lines from the agent's reach: each off or limited item with Seti's reason and how
 * the agent asks for it, at most eight, and the rest as a count. Null when nothing is off.
 */
export async function reachContext(taskId: string): Promise<string | null> {
  const found = await promptReach(taskId)
  if (found === null) {
    return null
  }
  const { task, reach } = found
  const { shown, more } = reachOffItems(reach)
  if (shown.length === 0 && more === 0) {
    return null
  }
  const where = task.seti_control === 'off' ? 'the user sees them in your access' : 'agent_access lists them'
  const lines = shown.map((item) => `- ${reachLine(item, reach.isolation, task.seti_control)}`)
  const rest = more === 0 ? [] : [`- ${String(more)} more; ${where}.`]
  return [HEAD, ...lines, ...rest].join('\n')
}

/** The lean form on a small window: only how many items are off and where to read why. */
export async function reachCountContext(taskId: string): Promise<string | null> {
  const found = await promptReach(taskId)
  if (found === null) {
    return null
  }
  const { shown, more } = reachOffItems(found.reach)
  const count = shown.length + more
  if (count === 0) {
    return null
  }
  const where = found.task.seti_control === 'off' ? 'the user sees why in your access' : 'agent_access says why'
  return `${String(count)} ${count === 1 ? 'item of your access is' : 'items of your access are'} off or not working; ${where}.`
}
