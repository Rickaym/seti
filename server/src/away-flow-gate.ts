import { answerAway, askKey, type AwayOn } from './away-answers.js'
import { flowAllows, flowContext, flowKind, type FlowCall } from './away-flow.js'
import { sandboxed } from './aws-access.js'
import { tasks } from './db.js'

/** Past one unanswered call allowed every three minutes, an agent is likely looping. */
export const FLOW_AGENT_HOUR = 20

/** Across agents, a ceiling that keeps a burst of agents from running unattended for long. */
export const FLOW_ALL_HOUR = 60

const HOUR_MS = 3_600_000

/** When Flow allowed each agent's calls in the last hour; a restart starts the count again. */
const allowedAt = new Map<string, number[]>()

function lastHour(at: number): { agent: (taskId: string) => number; all: number } {
  let all = 0
  for (const [taskId, times] of allowedAt) {
    const recent = times.filter((time) => at - time < HOUR_MS)
    if (recent.length === 0) {
      allowedAt.delete(taskId)
    } else {
      allowedAt.set(taskId, recent)
    }
    all += recent.length
  }
  return { agent: (taskId) => allowedAt.get(taskId)?.length ?? 0, all }
}

/** Whether Flow may allow one more call of the agent now, under both caps. */
export function underCaps(taskId: string, at = Date.now()): boolean {
  const counts = lastHour(at)
  return counts.agent(taskId) < FLOW_AGENT_HOUR && counts.all < FLOW_ALL_HOUR
}

/** Forgets the hour's allows, for tests. */
export function resetFlowCaps(): void {
  allowedAt.clear()
}

/**
 * In Flow, allows the held call once when it is low-stakes by FLOW_KINDS and both caps have room:
 * audited as Seti's, left in Missed, noted in the transcript. Returns what the agent reads beside
 * the call, or null when Flow holds it as Hold would. It adds no rule and changes no setting.
 */
export async function flowAllow(taskId: string, on: AwayOn, call: FlowCall, what: string): Promise<string | null> {
  const task = on.mode === 'flow' ? await tasks.get(taskId) : undefined
  if (task === undefined || !underCaps(taskId)) {
    return null
  }
  const kind = await flowKind(call, flowContext(task, await sandboxed(task)))
  if (!flowAllows(kind)) {
    return null
  }
  allowedAt.set(taskId, [...(allowedAt.get(taskId) ?? []), Date.now()])
  const key = askKey('flow', call.tool, call.input)
  return answerAway(taskId, on, { outcome: 'allowed', key, what, flowKind: kind })
}
