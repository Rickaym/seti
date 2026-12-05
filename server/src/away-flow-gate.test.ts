import { randomUUID } from 'node:crypto'
import type { AwayState, RequestAcks, Task } from '@seti/shared'
import { afterEach, describe, expect, it } from 'vitest'
import { asAgent } from './access.js'
import { createApp } from './app.js'
import type { AwayOn } from './away-answers.js'
import { FLOW_AGENT_HOUR, FLOW_ALL_HOUR, flowAllow, resetFlowCaps } from './away-flow-gate.js'
import { setAway } from './away.js'
import { tasks } from './db.js'
import { auditEvents } from './store/audit.js'
import { EA_AUTH, USER_AUTH } from './test-auth.js'

const app = createApp()

async function newTask(): Promise<Task> {
  const id = `flow-${randomUUID().slice(0, 8)}`
  await tasks.insert({ id, title: id, repo_id: null, cwd: '/tmp', worktree: false, pr_urls: [] })
  const task = await tasks.get(id)
  if (task === undefined) {
    throw new Error('no task')
  }
  return task
}

async function put(body: object, auth: object = USER_AUTH): Promise<{ status: number; data: AwayState }> {
  const res = await app.request('/api/notifications/away', {
    method: 'PUT',
    headers: { host: 'localhost', 'content-type': 'application/json', ...auth },
    body: JSON.stringify(body),
  })
  return { status: res.status, data: ((await res.json()) as { data: AwayState }).data }
}

const acksOf = async (taskId: string) => {
  const res = await app.request(`/api/requests/acks?task_id=${taskId}`, {
    headers: { host: 'localhost', ...USER_AUTH },
  })
  return ((await res.json()) as { data: RequestAcks }).data.acks
}

const ON: AwayOn = { since: '2026-01-01T00:00:00.000Z', message: 'Back soon.', mode: 'flow' }
const read = (n: number) => ({ tool: 'Read', input: { file_path: `/tmp/file-${String(n)}` }, kind: 'tool' as const })

afterEach(async () => {
  resetFlowCaps()
  await setAway({ on: false, mode: 'hold' })
})

describe('Away in Flow, the gate', () => {
  it('allows a low-stakes call once, audited as Seti and left in Missed with its own mark', async () => {
    const task = await newTask()
    expect(await flowAllow(task.id, ON, read(1), 'Read: /tmp/file-1')).toBe(
      '[Away; only low-stakes calls run] Allowed once while the user is away.',
    )
    expect(await acksOf(task.id)).toMatchObject([{ reason: 'away', outcome: 'allowed', what: 'Read: /tmp/file-1' }])
    await auditEvents.settled()
    expect(await auditEvents.latest('task.away_allowed')).toMatchObject({
      actor: 'system',
      subject_id: task.id,
      detail: { mode: 'flow', flow_kind: 'read' },
    })
  })

  it('holds what is not low-stakes, and everything in Hold', async () => {
    const task = await newTask()
    const push = { tool: 'Bash', input: { command: 'git push origin main' }, kind: 'tool' as const }
    expect(await flowAllow(task.id, ON, push, 'Bash: git push origin main')).toBeNull()
    expect(await flowAllow(task.id, { ...ON, mode: 'hold' }, read(1), 'Read')).toBeNull()
    expect(await acksOf(task.id)).toEqual([])
  })

  it('holds past the per-agent cap, and past the cap across agents', async () => {
    const first = await newTask()
    for (let n = 0; n < FLOW_AGENT_HOUR; n += 1) {
      expect(await flowAllow(first.id, ON, read(n), 'Read')).not.toBeNull()
    }
    expect(await flowAllow(first.id, ON, read(99), 'Read')).toBeNull()
    for (let agent = 1; agent < FLOW_ALL_HOUR / FLOW_AGENT_HOUR; agent += 1) {
      const next = await newTask()
      for (let n = 0; n < FLOW_AGENT_HOUR; n += 1) {
        await flowAllow(next.id, ON, read(n), 'Read')
      }
    }
    expect(await flowAllow((await newTask()).id, ON, read(1), 'Read')).toBeNull()
  })

  it('lets only the user pick Flow or turn Away on in it; the EA keeps Hold', async () => {
    expect((await put({ mode: 'flow' }, EA_AUTH)).status).toBe(403)
    expect((await put({ on: true, mode: 'flow' }, EA_AUTH)).status).toBe(403)
    expect((await put({ mode: 'flow' })).data.mode).toBe('flow')
    expect((await put({ on: true }, EA_AUTH)).status).toBe(403)
    expect((await put({ on: true, mode: 'hold' }, EA_AUTH)).data).toMatchObject({ on: true, mode: 'hold' })
    const agent = { ...(await newTask()), seti_control: 'full' as const }
    await expect(asAgent(agent, async () => setAway({ mode: 'flow' }))).rejects.toThrow(/Away/)
  })
})
