import { projectRuntime, storedRuntime, type MessageBody, type RuntimeEvent } from '@seti/shared'
import { eventColumns } from '../events/columns.js'
import type { Db } from '../pg.js'
import { scrubValue } from '../scrub.js'
import { storedJson } from '../stored-rows.js'
import { UsageTally } from '../usage/tally.js'
import { indexRuntimeRows } from './search-runtime.js'
import { toolUsage } from './usage.js'

export interface NewMessage {
  taskId: string
  body: MessageBody
  outward: string[]
  createdAt: string
}

/** What a message adds to the tool usage roll-up: its calls, their ends and a typed command. */
function usageOf(body: MessageBody, runtime: string, events: readonly RuntimeEvent[], at: string): UsageTally {
  const tally = new UsageTally()
  if (body.kind === 'prompt' && body.payload.auto !== true) {
    tally.prompt(at, '', body.payload.text)
  }
  tally.events(at, runtime, events)
  return tally
}

/** Stores a message with its credentials redacted, so the database never holds them. */
export async function insertMessage(db: Db, { taskId, body, outward, createdAt }: NewMessage): Promise<number> {
  const payload = storedJson(scrubValue(body.payload))
  const row = { task_id: taskId, kind: body.kind, payload, outward: JSON.stringify(outward), created_at: createdAt }
  const runtime = storedRuntime(body.kind === 'sdk' ? body.runtime : null)
  const events = body.kind === 'sdk' ? projectRuntime(runtime, body.payload) : []
  const columns = eventColumns(runtime, events)
  const [stored] = await db<{ id: number }[]>`INSERT INTO task_message ${db({ ...row, ...columns })} RETURNING id`
  if (stored === undefined) {
    throw new Error('Message was not recorded')
  }
  await indexRuntimeRows(db, [{ ...row, id: stored.id, runtime: columns.runtime }])
  const usage = usageOf(body, runtime, events, createdAt)
  if (!usage.empty) {
    await toolUsage.record(db, taskId, usage, createdAt)
  }
  return stored.id
}
