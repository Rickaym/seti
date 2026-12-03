import fs from 'node:fs'
import path from 'node:path'
import { STORED_RUNTIMES, type StoredRuntime, type Task, type TeamMessage } from '@seti/shared'
import { ProofFailure, waitFor, type Api } from './api.js'
import { cleanText, type Budget } from './results.js'
import { codeWord, must, replied, TURN_MS } from './run.js'
import { audited, lastWords, nextTurn, task, transcript, turnCount, type Turn } from './transcript.js'

/** Where each run of a scenario is recorded; Seti's offered models never read it. */
const SCENARIO_FILE = path.join(import.meta.dirname, '../../../shared/src/runtimes/proof-scenarios.json')

/** A runtime and one of its models. */
export interface Side {
  runtime: StoredRuntime
  model: string
}

interface ScenarioRow {
  scenario: 'workers'
  lead: string
  worker: string
  outcome: 'pass' | 'fail'
  reason: string
  cost_usd: number
  date: string
}

/** `claude:haiku,gemini:gemini-3.1-flash-lite` as the two sides a run tries each way. */
export function sidesOf(pair: string): [Side, Side] {
  const sides = pair.split(',').map((one): Side => {
    const [runtime, model] = one.split(':')
    const known = STORED_RUNTIMES.find((each) => each === runtime)
    if (known === undefined || model === undefined || model === '') {
      throw new Error(`--pair takes runtime:model,runtime:model, not ${pair}`)
    }
    return { runtime: known, model }
  })
  const [a, b] = sides
  if (a === undefined || b === undefined || sides.length !== 2) {
    throw new Error(`--pair takes two sides, not ${pair}`)
  }
  return [a, b]
}

const called = (turn: Turn, name: string) => turn.calls.some((call) => call.name.includes(name))

/** The agent the lead started, once Seti lists it. */
async function workerOf(client: Api, leadId: string): Promise<Task> {
  return waitFor('the worker the lead started', TURN_MS, async () => {
    const all = await client.get<Task[]>('/api/tasks')
    return all.find((each) => each.delegated_by === leadId) ?? null
  })
}

/** The worker's reply to the lead's message: in its own reply, or in a message it posted. */
async function workerReplied(client: Api, workerId: string, word: string): Promise<void> {
  await waitFor(`the worker's reply holding ${word}`, TURN_MS, async () => {
    const { events } = await transcript(client, workerId)
    const said = events.some((event) => event.type === 'message' && event.role === 'agent' && event.text.includes(word))
    const posted = (await client.get<TeamMessage[]>('/api/team/messages')).some(
      (message) => message.author_task_id === workerId && message.text.includes(word),
    )
    return said || posted ? true : null
  })
}

/** Waits until the lead ends the turns the worker's updates started, so the next one is ours. */
async function settled(client: Api, leadId: string): Promise<number> {
  await waitFor('the lead to go idle', TURN_MS, async () =>
    (await task(client, leadId)).status === 'running' ? null : true,
  )
  return turnCount(client, leadId)
}

/**
 * A lead at Seti control Self starts a worker on the other side with a tiny task, waits for
 * it in the call, waits on its next turn with await_agent, messages it and archives it.
 */
async function leadAndWorker(client: Api, lead: Side, worker: Side, started: string[]): Promise<void> {
  const [made, asked, archived] = [codeWord('MADE'), codeWord('ASKED'), codeWord('ARCHIVED')]
  const brief = `Create a file named proof.txt in your folder holding the word ${made}, then reply with the single word ${made}.`
  const created = await client.send<Task>('POST', '/api/tasks', {
    title: `Proof lead ${lead.runtime}`,
    seti_control: 'self',
    workers: true,
    runtime: lead.runtime,
    model: lead.model,
    prompt:
      `Call Seti's start_task tool with runtime ${worker.runtime}, model ${worker.model}, wait_minutes 5 and this ` +
      `prompt: "${brief}". Then call await_agent on that worker, then call post_team_chat with to set to the ` +
      `worker's id and the text "Reply with the single word ${asked}." Then reply with the single word SENT.`,
  })
  started.push(created.id)
  const first = await nextTurn(client, created.id, 0, TURN_MS)
  replied(first, 'SENT', "the lead's turn")
  for (const tool of ['start_task', 'await_agent', 'post_team_chat']) {
    must(called(first, tool), `the lead never called ${tool}`)
  }
  const helper = await workerOf(client, created.id)
  started.push(helper.id)
  must(helper.runtime === worker.runtime, `the worker runs on ${helper.runtime}`)
  must(helper.sandbox && helper.seti_control === 'self', 'the worker is not sandboxed at Seti control Self')
  must(JSON.stringify(first.results).includes(made), "the lead's start_task result lacks the worker's reply")
  await workerReplied(client, helper.id, asked)
  const before = await settled(client, created.id)
  const last = await sayLead(client, created.id, archived, before)
  replied(last, archived, "the lead's last turn")
  must(called(last, 'archive_agent'), 'the lead never called archive_agent')
  must((await task(client, helper.id)).archived_at !== null, 'the worker is not archived')
  must(await audited(client, 'task.archived', helper.id), 'the archive was not audited')
}

async function sayLead(client: Api, leadId: string, word: string, before: number): Promise<Turn> {
  const prompt = `Archive your worker with Seti's archive_agent tool, then reply with the single word ${word}.`
  await client.send('POST', `/api/tasks/${leadId}/messages`, { prompt })
  return nextTurn(client, leadId, before, TURN_MS)
}

function record(row: ScenarioRow): void {
  const old = fs.existsSync(SCENARIO_FILE)
    ? (JSON.parse(fs.readFileSync(SCENARIO_FILE, 'utf8')) as { rows: ScenarioRow[] }).rows
    : []
  const rows = [...old.filter((each) => each.lead !== row.lead || each.worker !== row.worker), row]
  fs.writeFileSync(SCENARIO_FILE, `${JSON.stringify({ rows }, null, 2)}\n`)
}

/** Runs the workers scenario one way, records it, and adds what its agents cost to the budget. */
export async function workersScenario(client: Api, lead: Side, worker: Side, budget: Budget): Promise<ScenarioRow> {
  const started: string[] = []
  let reason = ''
  try {
    await leadAndWorker(client, lead, worker, started)
  } catch (e) {
    const words = await Promise.all(started.map(async (id) => lastWords(client, id).catch(() => '')))
    const failed = e instanceof ProofFailure || e instanceof Error ? e.message : String(e)
    reason = cleanText(`${failed}; ${words.join(' | ')}`).slice(0, 600)
  }
  let cost = 0
  for (const id of started) {
    const agent = await task(client, id)
    if (agent.status === 'running') {
      await client.send('POST', `/api/tasks/${id}/stop`)
    }
    cost += agent.cost_usd
  }
  budget.add(cost)
  const row: ScenarioRow = {
    scenario: 'workers',
    lead: `${lead.runtime}:${lead.model}`,
    worker: `${worker.runtime}:${worker.model}`,
    outcome: reason === '' ? 'pass' : 'fail',
    reason,
    cost_usd: Number(cost.toFixed(4)),
    date: new Date().toISOString().slice(0, 10),
  }
  record(row)
  return row
}
