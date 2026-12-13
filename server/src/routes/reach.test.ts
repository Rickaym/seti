import { randomBytes } from 'node:crypto'
import { connectionCreateInput, type AgentReach, type Task } from '@seti/shared'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type * as Access from '../access.js'
import { asAgent, asMod } from '../access.js'
import { createApp } from '../app.js'
import { createConnection } from '../connections.js'
import { messages, tasks } from '../db.js'
import { agentReach } from '../reach.js'
import { shellCall } from '../shell-fixtures.js'
import { auditEvents } from '../store/audit.js'
import { egressDays } from '../store/egress-days.js'
import { socketDays } from '../store/socket-days.js'
import { setHostNetwork } from '../store/task-network.js'
import { userApi } from '../test-api.js'
import { EA_AUTH } from '../test-auth.js'

const source = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }))

vi.mock('../access.js', async (importOriginal) => {
  const real = await importOriginal<typeof Access>()
  return { ...real, currentRequestSource: () => source.current ?? real.currentRequestSource() }
})

afterEach(() => {
  source.current = null
})

const app = createApp()
const { send } = userApi(app)

async function newTask(id: string): Promise<Task> {
  await tasks.insert({ id, title: id, repo_id: null, cwd: '/work/reach', worktree: false, pr_urls: [] })
  const task = await tasks.get(id)
  if (task === undefined) {
    throw new Error('the task was not stored')
  }
  return task
}

const one = await newTask('reach-one')
const other = await newTask('reach-other')

describe('GET /api/tasks/:id/reach', () => {
  it('answers the user and the EA, and records nothing in the audit log', async () => {
    const before = (await auditEvents.page({ limit: 1 })).events.at(0)?.id ?? 0
    const user = await send<AgentReach>('GET', `/tasks/${one.id}/reach`)
    expect(user.status).toBe(200)
    expect(user.data).toMatchObject({ task_id: one.id, days: 7 })
    expect(user.data.items.map((item) => item.key)).toContain('network')
    const ea = await send<AgentReach>('GET', `/tasks/${one.id}/reach?days=30`, undefined, EA_AUTH)
    expect(ea.status).toBe(200)
    expect(ea.data.days).toBe(30)
    expect((await auditEvents.page({ limit: 1 })).events.at(0)?.id ?? 0).toBe(before)
  })

  it('lists the hosts its proxy reached in the window and when counting began', async () => {
    const today = new Date().toISOString().slice(0, 10)
    await egressDays.add(one.id, [
      { day: today, host: 'api.vendor.test', port: 443, via: 'connection:c1', requests: 3, writes: 1 },
      { day: '2020-01-01', host: 'old.vendor.test', port: 443, via: 'allowlist', requests: 9, writes: 0 },
    ])
    const reach = await send<AgentReach>('GET', `/tasks/${one.id}/reach`)
    expect(reach.data.reached).toEqual([
      { host: 'api.vendor.test', port: 443, via: 'connection:c1', requests: 3, writes: 1, last_day: today },
    ])
    expect(reach.data.counting_since).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(reach.data.counting_since >= one.created_at.slice(0, 10)).toBe(true)
  })

  it('refuses a window past 30 days', async () => {
    expect((await send('GET', `/tasks/${one.id}/reach?days=31`)).status).toBe(400)
  })

  it('lets an agent read itself at every level and others only at Full', async () => {
    for (const level of ['off', 'self', 'full'] as const) {
      const reach = await asAgent({ ...one, seti_control: level }, async () => agentReach(one))
      expect(reach.task_id).toBe(one.id)
    }
    await expect(asAgent(one, async () => agentReach(other))).rejects.toThrow(/Seti control Self/)
    const full = await asAgent({ ...one, seti_control: 'full' }, async () => agentReach(other))
    expect(full.task_id).toBe(other.id)
  })

  it('refuses mods and paired devices', async () => {
    await expect(asMod({ id: 'sample', grants: [] }, async () => agentReach(one))).rejects.toThrow(/Mods cannot/)
    source.current = { via: 'device', deviceId: 'd1', name: 'Phone', scopes: ['widget'], showNames: false }
    expect((await send('GET', `/tasks/${one.id}/reach`)).status).toBe(403)
  })

  it('names a connection and its hosts, never its value', async () => {
    const value = `planted${randomBytes(12).toString('hex')}`
    const input = connectionCreateInput.parse({
      name: 'reach_api',
      kind: 'key',
      env: 'REACH_API_KEY',
      hosts: ['api.reach.example'],
      values: { value },
      profile_ids: [one.profile_id],
    })
    await createConnection(input)
    const reach = await send<AgentReach>('GET', `/tasks/${one.id}/reach`)
    const keys = reach.data.items.filter((item) => item.group === 'keys').map((item) => item.name)
    expect(keys).toContain('reach_api')
    expect(JSON.stringify(reach.data)).not.toContain(value)
  })

  it('tells the user and the EA what would change in the sandbox for an agent outside it', async () => {
    const outside = await newTask('reach-outside')
    await tasks.setSandbox(outside.id, false)
    await messages.insert(outside.id, shellCall('toolu_r1', { command: 'docker ps && cat /srv/reach-data/a.csv' }), [])
    await messages.insert(outside.id, shellCall('toolu_r2', { command: 'sipp -sn uac 10.0.0.5' }), [])
    const user = await send<AgentReach>('GET', `/tasks/${outside.id}/reach`)
    expect(user.data.isolation).toBe('none')
    const keys = user.data.moving?.items.map((item) => item.key) ?? []
    expect(keys).toEqual(expect.arrayContaining(['docker:docker', 'folder:/srv/reach-data', 'network:sipp']))
    expect(JSON.stringify(user.data.moving)).not.toContain('a.csv')
    const ea = await send<AgentReach>('GET', `/tasks/${outside.id}/reach`, undefined, EA_AUTH)
    expect(ea.data.moving?.items.map((item) => item.key)).toEqual(keys)
  })

  it('gives agents no list of what would change, and none for a sandboxed agent', async () => {
    const outside = await newTask('reach-outside-agent')
    await tasks.setSandbox(outside.id, false)
    const self = await asAgent({ ...outside, seti_control: 'self' }, async () => agentReach(outside))
    expect(self.moving).toBeNull()
    const full = await asAgent({ ...one, seti_control: 'full' }, async () => agentReach(outside))
    expect(full.moving).toBeNull()
    expect((await send<AgentReach>('GET', `/tasks/${one.id}/reach`)).data.moving).toBeNull()
  })

  it("counts an open agent's sampled sockets as its use of what Host network opens", async () => {
    const open = await newTask('reach-open-sockets')
    await setHostNetwork(open.id, { reason: 'non_http', note: null })
    const today = new Date().toISOString().slice(0, 10)
    await socketDays.add(open.id, today, [{ proto: 'udp', class: 'private', port: 5060 }])
    await socketDays.add(open.id, today, [{ proto: 'udp', class: 'private', port: 5060 }])
    const reach = await send<AgentReach>('GET', `/tasks/${open.id}/reach`)
    expect(reach.data.isolation).toBe('open')
    expect(reach.data.sockets).toEqual([{ proto: 'udp', class: 'private', port: 5060, samples: 2, last_day: today }])
    const protocols = reach.data.items.find((item) => item.key === 'net:other')
    expect(protocols?.used).toEqual({ requests: 2, writes: null, last_day: today })
    expect(reach.data.items.find((item) => item.key === 'net:machine')?.used).toBeNull()
  })
})
