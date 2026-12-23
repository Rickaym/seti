import type { PromptPayload } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { messages, tasks } from './db.js'

let count = 0

async function newTask(): Promise<string> {
  const id = `queued-settle-${String(++count)}`
  await tasks.insert({ id, title: `Queued ${String(count)}`, repo_id: null, cwd: '/tmp', worktree: false, pr_urls: [] })
  return id
}

const queue = async (taskId: string, text: string) =>
  (await messages.insert(taskId, { kind: 'prompt', payload: { text, queued: 'waiting' } }, [])).id

const note = async (taskId: string) =>
  (await messages.insert(taskId, { kind: 'seti', payload: { error: 'agent output' } }, [])).id

async function payloadOf(taskId: string, id: number): Promise<PromptPayload | null> {
  const row = await messages.get(taskId, id)
  return row?.kind === 'prompt' ? row.payload : null
}

describe('settling a queued prompt', () => {
  it('records the latest row when the agent took it, past later prompts still waiting', async () => {
    const id = await newTask()
    const other = await newTask()
    await messages.insert(id, { kind: 'prompt', payload: { text: 'first' } }, [])
    const queued = await queue(id, 'second')
    await note(id)
    const latest = await note(id)
    const waiting = await queue(id, 'third')
    await note(other)
    expect(await messages.settleQueued(id, queued, 'delivered')).toBe(true)
    expect(await payloadOf(id, queued)).toEqual({ text: 'second', queued: 'delivered', delivered_after: latest })
    expect(await payloadOf(id, waiting)).toEqual({ text: 'third', queued: 'waiting' })
  })

  it('records no row when the task has none but prompts still waiting', async () => {
    const id = await newTask()
    const queued = await queue(id, 'alone')
    expect(await messages.settleQueued(id, queued, 'delivered')).toBe(true)
    expect(await payloadOf(id, queued)).toEqual({ text: 'alone', queued: 'delivered' })
  })

  it('settles once and records nothing for a message taken back', async () => {
    const id = await newTask()
    const queued = await queue(id, 'later')
    await note(id)
    expect(await messages.settleQueued(id, queued, 'removed')).toBe(true)
    expect(await messages.settleQueued(id, queued, 'delivered')).toBe(false)
    expect(await payloadOf(id, queued)).toEqual({ text: 'later', queued: 'removed' })
  })
})
