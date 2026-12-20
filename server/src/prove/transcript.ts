import type { AuditPage, PermissionRequest, RuntimeEvent, Task } from '@seti/shared'
import { Looped, NoAccess, UsageLimit, waitFor, type Api } from './api.js'

const PAGE = 200
/** More tool calls than any feature's one-line prompt needs: the model is looping. */
const MAX_CALLS = 8
const NO_ACCESS =
  /model_not_found|does not exist|do not have access|does not have access|not found for API|not supported/i
const LIMIT = /usage limit|rate limit|limit reached|quota/i

interface Row {
  id: number
  kind: string
  payload: unknown
}

/** Every neutral event of an agent's transcript so far, and the raw rows for leak checks. */
export async function transcript(
  client: Api,
  taskId: string,
): Promise<{ events: RuntimeEvent[]; raw: string; rows: Row[] }> {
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
  return { events, raw: JSON.stringify(rows), rows }
}

type Ended = Extract<RuntimeEvent, { type: 'turn.ended' }>

/** One finished turn: how it ended, what the agent said and the calls it made. */
export interface Turn {
  ended: Ended
  text: string
  calls: Extract<RuntimeEvent, { type: 'tool.started' }>['call'][]
  results: Extract<RuntimeEvent, { type: 'tool.ended' }>[]
}

const endedTurns = (events: RuntimeEvent[]) =>
  events.filter((event) => event.type === 'turn.ended' && event.thread === '')

/** How many turns the agent has ended, to wait for the next one. */
export async function turnCount(client: Api, taskId: string): Promise<number> {
  return endedTurns((await transcript(client, taskId)).events).length
}

function lastTurn(all: RuntimeEvent[]): Turn | null {
  const events = all.filter((event) => event.thread === '')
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

const calls = (events: RuntimeEvent[]) =>
  events.filter((event) => event.type === 'tool.started' && event.thread === '').length

/** Waits for the agent's turn after its `before`th to end; stops an agent that loops. */
/** The agent's last notice, Seti error or call, to explain a turn that never ended. */
export async function lastWords(client: Api, taskId: string): Promise<string> {
  const { rows } = await transcript(client, taskId)
  const said = rows.flatMap((row) => {
    const payload = row.payload as { error?: unknown } | RuntimeEvent[]
    if (row.kind === 'seti' && !Array.isArray(payload) && typeof payload.error === 'string') {
      return [payload.error]
    }
    const events = Array.isArray(payload) ? payload : []
    return events.flatMap((event) => {
      if (event.type === 'notice' || event.type === 'policy.denied') {
        return [JSON.stringify(event)]
      }
      if (event.type === 'message' && event.role === 'agent') {
        return [`said "${event.text.replace(/\s+/g, ' ').slice(0, 100)}"`]
      }
      return event.type === 'tool.started' ? [`${event.call.name} started`] : []
    })
  })
  const task = await client.get<Task>(`/api/tasks/${taskId}`)
  const held = (await client.get<PermissionRequest[]>(`/api/tasks/${taskId}/permission-requests`))
    .filter((each) => each.state === 'pending')
    .map((each) => each.tool_name)
  const error = task.last_error === null ? '' : `, ${task.last_error}`
  const called = [
    ...new Set(
      rows
        .flatMap((row) => (Array.isArray(row.payload) ? (row.payload as RuntimeEvent[]) : []))
        .flatMap((event) => (event.type === 'tool.started' ? [event.call.name] : [])),
    ),
  ]
  return `status ${task.status}${error}; held: ${held.length === 0 ? 'none' : held.join(', ')}; calls: ${called.length === 0 ? 'none' : called.join(', ')}; last: ${said.at(-1) ?? 'nothing'}`
}

/** Stops an agent that made more calls since `from` than a one-line prompt needs. */
export async function stopLoop(client: Api, taskId: string, events: RuntimeEvent[], from = 0): Promise<void> {
  if (calls(events) - from > MAX_CALLS) {
    await client.send('POST', `/api/tasks/${taskId}/stop`)
    throw new Looped(`stopped after more than ${String(MAX_CALLS)} tool calls in one turn (loop)`)
  }
}

export async function nextTurn(client: Api, taskId: string, before: number, ms: number): Promise<Turn> {
  const startCalls = calls((await transcript(client, taskId)).events)
  return waitFor('the turn to end', ms, async () => {
    const { events } = await transcript(client, taskId)
    await stopLoop(client, taskId, events, startCalls)
    const turn = endedTurns(events).length > before ? lastTurn(events) : null
    const failed = turn?.ended.status === 'error' ? `${turn.ended.error ?? ''} ${turn.ended.result}` : ''
    if (turn !== null && (turn.ended.apiStatus === 403 || turn.ended.apiStatus === 404 || NO_ACCESS.test(failed))) {
      throw new NoAccess(`the key has no access to the model: ${failed.trim().slice(0, 160)}`)
    }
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
