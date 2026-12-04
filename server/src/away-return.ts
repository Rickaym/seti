import { awayCount, type AwayAgent, type AwayItem, type SetiInput } from '@seti/shared'
import { deliverInputs, wakeTask } from './inputs.js'
import { pushToEveryDevice } from './notifications.js'
import { away } from './store/away.js'
import { changeRequests } from './store/change-requests.js'
import { refreshBlocked } from './task-blocked.js'

const LISTED = 10

const LINES: Record<AwayItem['outcome'], string> = {
  denied: 'Denied',
  answered: 'Answered with the away message',
  shelved: 'Shelved',
}

function itemLine(item: AwayItem): string {
  const again = item.repeats > 0 ? ` (asked ${String(item.repeats + 1)} times)` : ''
  return `- ${LINES[item.outcome]}: ${item.what}${again}`
}

/** What an agent reads once the user is back: what Away answered for it; it may ask again. */
function backInput(since: string, agent: AwayAgent): SetiInput {
  const listed = agent.items.slice(0, LISTED).map(itemLine)
  const more = agent.items.length > LISTED ? [`- and ${String(agent.items.length - LISTED)} more`] : []
  return {
    source: 'seti',
    kind: 'back',
    request_id: since,
    subject: 'Away',
    title: 'The user is back',
    body: [
      'While the user was away, Seti answered these requests of yours for them:',
      ...listed,
      ...more,
      'Ask again for what you shelved or what was denied, if you still need it. A change request that ' +
        'still waits in Seti needs no new ask.',
    ].join('\n'),
    url: null,
  }
}

const plural = (count: number, word: string) => `${String(count)} ${word}${count === 1 ? '' : 's'}`

/** One push on return, about every agent at once, and none when Away answered nothing. */
async function pushSummary(agents: readonly AwayAgent[]): Promise<void> {
  const total = agents.reduce((sum, agent) => sum + awayCount(agent), 0)
  if (total === 0) {
    return
  }
  await pushToEveryDevice({
    title: 'While you were away',
    body: `Seti answered ${plural(total, 'request')} of ${plural(agents.length, 'agent')} for you`,
    tag: 'away',
    url: '/',
    kind: 'finished',
  })
}

/**
 * Ends one Away's effects: each agent Away answered is told once that the user is back, by an
 * update that starts a turn when it is idle and joins the next turn when it runs; shelved
 * changes come back into Needs you; and one push sums it up.
 */
export async function welcomeBack(since: string): Promise<AwayAgent[]> {
  const agents = await away.summary(since)
  const told = new Set(await away.tell(since))
  for (const agent of agents.filter((one) => told.has(one.task_id))) {
    await deliverInputs(agent.task_id, [backInput(since, agent)])
    await wakeTask(agent.task_id)
  }
  const shelved = await changeRequests.allPending(new Date().toISOString())
  for (const taskId of new Set(shelved.map((request) => request.task_id))) {
    await refreshBlocked(taskId)
  }
  await pushSummary(agents)
  return agents
}
