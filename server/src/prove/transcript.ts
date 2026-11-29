import type { AuditPage, RuntimeEvent, Task } from '@seti/shared'
import { ProofFailure, UsageLimit, waitFor, type Api } from './api.js'

const PAGE = 200
/** More tool calls than any feature's one-line prompt needs: the model is looping. */
const MAX_CALLS = 8
const LIMIT = /usage limit|rate limit|limit reached|quota/i

interface Row {
  id: number
  kind: string
  payload: unknown
}

/** Every neutral event of an agent's transcript so far, and the raw rows for leak checks. */
export async function transcript(client: Api, taskId: string): Promise<{ events: RuntimeEvent[]; raw: string }> {
  const rows: Row[] = []
  let after = 0
  for (;;) {
    const page = await client.get<{ messages: Row[] }>(
      `/api/tasks/${taskId}/messages?wire=events&after=${String(after)}&limit=${String(PAGE)}`,
    )
    rows.push(...page.messages)
    const last = page.messages.at(-1)
    if (last === undefined || page.messages.length < PAGE) {
      break
    }
    after = last.id
  }
  const events = rows.flatMap((row) =>
    row.kind === 'events' && Array.isArray(row.payload) ? (row.payload as RuntimeEvent[]) : [],
  )
  return { events, raw: JSON.stringify(rows) }
}

type Ended = Extract<RuntimeEvent, { type: 'turn.ended' }>

/** One finished turn: how it ended, what the agent said and the calls it made. */
export interface Turn {
  ended: Ended
  text: string
  calls: Extract<RuntimeEvent, { type: 'tool.started' }>['call'][]
  results: Extract<RuntimeEvent, { type: 'tool.ended' }>[]
}

const endedTurns = (events: RuntimeEvent[]) => events.filter((event) => event.type === 'turn.ended')

/** How many turns the agent has ended, to wait for the next one. */
export async function turnCount(client: Api, taskId: string): Promise<number> {
  return endedTurns((await transcript(client, taskId)).events).length
}

function lastTurn(events: RuntimeEvent[]): Turn | null {
  const ends = events.flatMap((event, index) => (event.type === 'turn.ended' ? [index] : []))
  const end = ends.at(-1)
  if (end === undefined) {
    return null
  }
  const start = (ends.at(-2) ?? -1) + 1
  const slice = events.slice(start, end + 1)
  return {
    ended: events[end] as Ended,
    text: slice.flatMap((event) => (event.type === 'message' && event.role === 'agent' ? [event.text] : [])).join('\n'),
    calls: slice.flatMap((event) => (event.type === 'tool.started' ? [event.call] : [])),
    results: slice.flatMap((event) => (event.type === 'tool.ended' ? [event] : [])),
  }
}

const calls = (events: RuntimeEvent[]) => events.filter((event) => event.type === 'tool.started').length

/** Waits for the agent's turn after its `before`th to end; stops an agent that loops. */
export async function nextTurn(client: Api, taskId: string, before: number, ms: number): Promise<Turn> {
  const startCalls = calls((await transcript(client, taskId)).events)
  return waitFor('the turn to end', ms, async () => {
    const { events } = await transcript(client, taskId)
    if (calls(events) - startCalls > MAX_CALLS) {
      await client.send('POST', `/api/tasks/${taskId}/stop`)
      throw new ProofFailure(`stopped after more than ${String(MAX_CALLS)} tool calls in one turn (loop)`)
    }
    const turn = endedTurns(events).length > before ? lastTurn(events) : null
    const failed = turn?.ended.status === 'error' ? `${turn.ended.error ?? ''} ${turn.ended.result}` : ''
    if (turn !== null && (turn.ended.apiStatus === 429 || LIMIT.test(failed))) {
      throw new UsageLimit(`the provider refused for a usage limit: ${turn.ended.error ?? turn.ended.result}`)
    }
    return turn
  })
}

export const task = async (client: Api, taskId: string) => client.get<Task>(`/api/tasks/${taskId}`)

/** Whether the audit log holds an event of `kind` about the agent. */
export async function audited(client: Api, kind: string, taskId: string): Promise<boolean> {
  const page = await client.get<AuditPage>(`/api/audit?kind=${kind}`)
  return page.events.some((event) => event.subject_id === taskId)
}
