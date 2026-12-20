import { randomUUID } from 'node:crypto'
import type { AskFrame } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { messages, tasks } from './db.js'
import { AskLedger } from './node-inbox.js'
import { nodeLink } from './node-link.js'
import './runner.js'

let count = 0

async function runningTask(): Promise<string> {
  count += 1
  const id = `prompt-open-${String(count)}`
  await tasks.insert({ id, title: `Prompt ${String(count)}`, repo_id: null, cwd: '/tmp', worktree: false, pr_urls: [] })
  await tasks.setStatus(id, 'running', null)
  return id
}

/** A control plane that answers the node's asks, until it crashes. */
const controlPlane = () => new AskLedger(async (frame, signal) => nodeLink.answer(frame, signal))

const promptRows = async (taskId: string) =>
  (await messages.page(taskId, 50)).messages.filter((row) => row.kind === 'prompt')

function openAsk(agent: string, prompt: string): AskFrame {
  const next = { prompt, interrupted: false }
  return { type: 'ask', id: randomUUID(), agent, ask: 'prompt.open', body: { next, queued: false } }
}

describe('the prompt row of a message a node sends', () => {
  it('is recorded once when the control plane crashes after answering and before the reply goes out', async () => {
    const id = await runningTask()
    const ask = openAsk(id, 'Ship the fix')
    const lost = await controlPlane().receive(ask)
    expect(lost.type).toBe('ask.answer')

    const again = await controlPlane().receive(ask)
    expect(again).toEqual(lost)
    const rows = await promptRows(id)
    expect(rows).toHaveLength(1)
    expect(again).toMatchObject({ answer: { promptId: rows[0]?.id, text: 'Ship the fix' } })
  })

  it('replays the same role update and acknowledgement across a lost reply', async () => {
    const id = await runningTask()
    const frame = openAsk(id, 'Continue')
    const ask = { ...frame, body: { next: { prompt: 'Continue', interrupted: false }, queued: true, packStamp: 'old' } }
    const first = await controlPlane().receive(ask)
    expect(first).toHaveProperty('answer.packStamp', expect.stringMatching(/^[0-9a-f]{64}\.[0-9a-f]{64}$/))
    expect(first).toHaveProperty('answer.text', expect.stringContaining('SETI updated'))
    expect(await controlPlane().receive(ask)).toEqual(first)
    expect(await promptRows(id)).toHaveLength(1)
  })

  it('prefaces queued input when the role was removed, keeping the prompt row intact', async () => {
    const id = await runningTask()
    const next = { prompt: 'Continue', interrupted: false }
    const result = await nodeLink.ask(id, 'prompt.open', { next, queued: true, packStamp: 'old' })
    expect(result.text).toContain('No role or reference packs')
    expect(result.text).toContain('Continue')
    expect((await promptRows(id))[0]?.payload).toMatchObject({ text: 'Continue' })
    const same = await nodeLink.ask(id, 'prompt.open', { next, queued: true, packStamp: result.packStamp })
    expect(same.text).not.toContain('SETI updated')
  })

  it('gets a row of its own for each message the node sends', async () => {
    const id = await runningTask()
    await controlPlane().receive(openAsk(id, 'First'))
    await controlPlane().receive(openAsk(id, 'Second'))
    expect((await promptRows(id)).map((row) => row.payload)).toMatchObject([{ text: 'First' }, { text: 'Second' }])
  })
})
