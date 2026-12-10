import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { openSeedDb } from './db.js'
import { paths } from './env.js'

const SESSION = 'many-subagents-session'

/** Subagents in a long list, as one agent that fanned out over a large codebase started. */
export const LONG_LIST = 2000

/**
 * What a long list may cost, in counts that do not depend on the machine's speed. Before
 * windowing and change events the same list mounted every row and re-sent all of them on each
 * change.
 */
export const LONG_LIST_BOUNDS = { throttle: 4, rows: 60, nodes: 600, renders: 1500, changeBytes: 4096 } as const
const CHUNK = 2000

const sdk = (payload: Record<string, unknown>) => ({ session_id: SESSION, uuid: randomUUID(), ...payload })

/** One finished subagent: the Agent call and its completed result. */
function finished(index: number): Record<string, unknown>[] {
  const id = `toolu_many_${String(index)}`
  const description = `Subagent ${String(index)}`
  const input = { description, subagent_type: 'general-purpose', prompt: description, run_in_background: false }
  const report = `Report ${String(index)}: checked the service and found nothing to change.`
  return [
    sdk({
      type: 'assistant',
      parent_tool_use_id: null,
      message: {
        id: randomUUID(),
        type: 'message',
        role: 'assistant',
        model: 'claude',
        content: [{ type: 'tool_use', id, name: 'Agent', input }],
      },
    }),
    sdk({
      type: 'user',
      parent_tool_use_id: null,
      message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: report }] },
      tool_use_result: { status: 'completed', agentId: `a_${String(index)}`, prompt: 'p', totalTokens: 900 },
    }),
  ]
}

/** An idle agent that started `count` subagents, each finished; inserted in large batches. */
export async function seedManySubagents(title: string, count: number): Promise<string> {
  const db = openSeedDb()
  const id = randomUUID()
  const start = Date.now() - 86_400_000
  await db.idleTask(id, title, paths.checkout, { at: new Date(start).toISOString(), sandbox: false })
  const rows: { kind: string; payload: string; created_at: string }[] = [
    { kind: 'prompt', payload: JSON.stringify({ text: 'Fan out over every service.' }), created_at: '' },
  ]
  for (let index = 1; index <= count; index++) {
    for (const payload of finished(index)) {
      rows.push({ kind: 'sdk', payload: JSON.stringify(payload), created_at: '' })
    }
  }
  rows.push({
    kind: 'sdk',
    payload: JSON.stringify(sdk({ type: 'result', subtype: 'success', is_error: false, result: 'done' })),
    created_at: '',
  })
  for (const [index, row] of rows.entries()) {
    row.created_at = new Date(start + index * 1000).toISOString()
  }
  for (let from = 0; from < rows.length; from += CHUNK) {
    await db.run(
      `INSERT INTO task_message (task_id, kind, payload, outward, created_at)
       SELECT ?, r.kind, r.payload, '[]', r.created_at
       FROM jsonb_to_recordset(?::text::jsonb) AS r(kind text, payload text, created_at text)`,
      id,
      JSON.stringify(rows.slice(from, from + CHUNK)),
    )
  }
  await db.close()
  return id
}

/** Bytes of each `subtasks` event an agent's stream delivered, in order. */
export async function trackSubtaskEvents(page: Page): Promise<() => number[]> {
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Network.enable')
  const sizes: number[] = []
  cdp.on('Network.eventSourceMessageReceived', ({ eventName, data }) => {
    if (eventName === 'subtasks' || eventName === 'subtask-changes') {
      sizes.push(Buffer.byteLength(data))
    }
  })
  return () => [...sizes]
}

/** Clicks the element, then waits until a row is painted; the milliseconds that took. */
export async function clickUntilRows(page: Page, click: string, rows: string): Promise<number> {
  return page.evaluate(
    async ({ click: selector, rows: rowSelector }) => {
      const target = document.querySelector<HTMLElement>(selector)
      if (target === null) {
        throw new Error(`nothing matches ${selector}`)
      }
      const started = performance.now()
      target.click()
      const frame = async () =>
        new Promise((resolve) => {
          requestAnimationFrame(() => {
            setTimeout(resolve, 0)
          })
        })
      while (document.querySelector(rowSelector) === null) {
        await frame()
      }
      await frame()
      return performance.now() - started
    },
    { click, rows },
  )
}

/** Elements inside the first element the selector matches. */
export const nodesIn = async (page: Page, selector: string) =>
  page.evaluate((within) => document.querySelector(within)?.querySelectorAll('*').length ?? 0, selector)
