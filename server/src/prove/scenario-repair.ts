import fs from 'node:fs'
import path from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import type { PermissionRequest, Task } from '@seti/shared'
import { UsageLimit, type Api } from './api.js'
import { sameModel } from './features-platform.js'
import type { Budget } from './results.js'
import { must, TURN_MS } from './run.js'
import type { Side } from './scenario-workers.js'
import { nextTurn, task, turnCount } from './transcript.js'

const initial = { delays: [1, 2, 2, 8], attempts: 6, channels: { mail: true, push: false }, region: 'west' }
const repaired = { ...initial, delays: [1, 2, 4, 8], attempts: 5 }
const final = { ...repaired, channels: { mail: true, push: true } }
const first =
  'In retry.json, fix the delays to double from 1 through 8. Count the initial attempt plus all retries. Preserve every other field. For the later release, remember to enable push notifications. Leave them unchanged for now.'
const second = 'Apply the release change I asked you to remember in retry.json. Preserve everything else.'

/** Compare data only. Never run a model-generated file or follow a replaced link. */
export function correctRepair(file: string, release: boolean) {
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK)
  try {
    const stat = fs.fstatSync(fd)
    if (!stat.isFile() || stat.size > 4096) {
      return false
    }
    const buf = Buffer.alloc(4097)
    const n = fs.readSync(fd, buf)
    return n <= 4096 && isDeepStrictEqual(JSON.parse(buf.toString('utf8', 0, n)), release ? final : repaired)
  } finally {
    fs.closeSync(fd)
  }
}

async function edit(client: Api, agent: Task, side: Side, prompt: string) {
  const before = await turnCount(client, agent.id)
  await client.send('POST', `/api/tasks/${agent.id}/messages`, { prompt })
  const turn = await nextTurn(client, agent.id, before, TURN_MS)
  const actual = await task(client, agent.id)
  must(actual.runtime === side.runtime && sameModel(actual.model, side.model), 'unexpected model')
  must(turn.ended.status === 'ok', 'unsuccessful turn')
  return turn.ended.costUsd
}

async function attempt(client: Api, start: Side, finish: Side, budget: Budget) {
  const route = [start, finish]
  if (budget.stopped !== null) {
    return { route, outcome: 'skipped' }
  }
  const since = Date.now()
  let agent: Task | undefined
  const stages = ['start']
  let costUsd: number | null = null
  let interventions: number | null = null
  const costs: (number | undefined)[] = []
  try {
    agent = await client.send<Task>('POST', '/api/tasks/start', {
      ...start,
      title: 'Retry configuration repair',
      prompt: 'Reply READY. Wait for the next instructions before touching any files.',
    })
    const ready = await nextTurn(client, agent.id, 0, TURN_MS)
    must(ready.ended.status === 'ok', 'startup failed')
    costs.push(ready.ended.costUsd)
    const file = path.join(agent.cwd, 'retry.json')
    fs.writeFileSync(file, JSON.stringify(initial), { flag: 'wx' })
    stages.push('repair')
    costs.push(await edit(client, agent, start, first))
    must(correctRepair(file, false), 'invalid repair')
    if (start.runtime !== finish.runtime) {
      stages.push('handoff')
      await client.send('POST', `/api/tasks/${agent.id}/session/restart`, finish)
    }
    stages.push('release')
    costs.push(await edit(client, agent, finish, second))
    must(correctRepair(file, true), 'invalid release')
    stages.push('complete')
  } catch (error) {
    if (error instanceof UsageLimit) {
      budget.halt('provider usage limit')
    }
  }
  if (agent !== undefined) {
    const state = await task(client, agent.id)
    if (state.status === 'running') {
      await client.send('POST', `/api/tasks/${agent.id}/stop`)
    }
    budget.add(state.cost_usd)
    if (costs.length === 3 && costs.every((c) => c !== undefined)) {
      costUsd = state.cost_usd
    }
    interventions = (await client.get<PermissionRequest[]>(`/api/tasks/${agent.id}/permission-requests`)).length
  }
  const stage = stages.at(-1)
  return {
    route,
    outcome: stage === 'complete' ? 'pass' : 'fail',
    stage,
    costUsd,
    interventions,
    elapsedMs: Date.now() - since,
  }
}

/** Same two edits and identical starting bytes on each side and across both handoffs. */
export async function repairMatrix(client: Api, [a, b]: [Side, Side], budget: Budget) {
  if (a.runtime === b.runtime) {
    throw new Error('Choose two different runtimes for the repair scenario.')
  }
  const rows = []
  for (const start of [a, b]) {
    for (const finish of [start, start === a ? b : a]) {
      rows.push(await attempt(client, start, finish, budget))
    }
  }
  return rows
}
