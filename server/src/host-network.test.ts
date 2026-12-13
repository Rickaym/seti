import { randomUUID } from 'node:crypto'
import net, { type AddressInfo } from 'node:net'
import { auditQuery, CLOUD_IDENTITY_ASK, type Task } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { asAgent, asMod } from './access.js'
import { createApp } from './app.js'
import { messages, tasks } from './db.js'
import { hostNetworkChange } from './host-network.js'
import { saveSandboxPolicy } from './sandbox-policy.js'
import { proposedChange } from './seti-commands/propose.js'
import { auditEvents } from './store/audit.js'
import { sandboxPolicy } from './store/sandbox.js'
import { updateTask } from './task-actions.js'
import { userApi } from './test-api.js'
import { EA_AUTH, USER_AUTH } from './test-auth.js'

const api = userApi(createApp())
const patch = async (id: string, body: unknown, auth: Record<string, string> = USER_AUTH) =>
  api.sendRaw('PATCH', `/tasks/${id}`, body, auth)

async function newTask(fields: { sandbox?: boolean; runtime?: Task['runtime'] } = {}): Promise<Task> {
  const id = randomUUID()
  const title = `Net ${id.slice(0, 8)}`
  await tasks.insert({ id, title, repo_id: null, cwd: '/tmp', worktree: false, pr_urls: [], ...fields })
  const task = await tasks.get(id)
  if (task === undefined) {
    throw new Error('task was not stored')
  }
  return task
}

const stored = async (id: string) => {
  const task = await tasks.get(id)
  return { on: task?.host_network, reason: task?.open_reason, note: task?.open_note }
}

const lastChange = async () =>
  (await auditEvents.page(auditQuery.parse({ kind: 'task.access_changed', limit: 1 }))).events[0]

describe('Host network', () => {
  it('starts off for every agent', async () => {
    expect(await stored((await newTask()).id)).toEqual({ on: false, reason: null, note: null })
  })

  it('goes on only with a reason, audited with it and noted in the transcript', async () => {
    const task = await newTask()
    expect((await patch(task.id, { host_network: true })).status).toBe(400)
    expect((await patch(task.id, { open_reason: 'non_http' })).status).toBe(400)
    expect((await patch(task.id, { host_network: true, open_reason: 'non_http' })).status).toBe(200)
    expect(await stored(task.id)).toEqual({ on: true, reason: 'non_http', note: null })
    const event = await lastChange()
    expect(event?.summary).toBe(`Turned Host network on for task "${task.title}": SIP or UDP`)
    expect(event?.detail).toMatchObject({ host_network: true, open_reason: 'non_http', open_note: null })
    const notes = (await messages.page(task.id, 5)).messages.map((row) => JSON.stringify(row))
    expect(notes.some((row) => row.includes('Host network on from the next turn: SIP or UDP'))).toBe(true)
  })

  it('takes a note with Other only, and refuses a note that looks like a credential', async () => {
    const task = await newTask()
    expect((await patch(task.id, { host_network: true, open_reason: 'other' })).status).toBe(400)
    const short = await patch(task.id, { host_network: true, open_reason: 'other', open_note: 'too short' })
    expect(short.status).toBe(400)
    const withNote = { host_network: true, open_reason: 'host_service', open_note: 'a service on this machine' }
    expect((await patch(task.id, withNote)).status).toBe(400)
    const secret = { host_network: true, open_reason: 'other', open_note: `key ghp_${'a'.repeat(36)}` }
    expect((await patch(task.id, secret)).status).toBe(422)
    expect((await stored(task.id)).on).toBe(false)
    const note = 'reaches the lab PBX over SIP trunks'
    expect((await patch(task.id, { host_network: true, open_reason: 'other', open_note: note })).status).toBe(200)
    expect(await stored(task.id)).toEqual({ on: true, reason: 'other', note })
  })

  it('goes off with its reason cleared, audited', async () => {
    const task = await newTask()
    await patch(task.id, { host_network: true, open_reason: 'host_service' })
    expect((await patch(task.id, { host_network: false })).status).toBe(200)
    expect(await stored(task.id)).toEqual({ on: false, reason: null, note: null })
    expect((await lastChange())?.detail).toMatchObject({ host_network: false })
  })

  it('refuses the EA, agents and mods, on or off', async () => {
    const task = await newTask()
    const on = { host_network: true, open_reason: 'non_http' } as const
    expect((await patch(task.id, on, EA_AUTH)).status).toBe(403)
    await expect(asAgent(task, async () => updateTask(task.id, on))).rejects.toThrow(
      "Agents cannot change an agent's Host network",
    )
    await expect(asMod({ id: 'net-mod', grants: [] }, async () => updateTask(task.id, on))).rejects.toThrow(
      "Mods cannot change an agent's Host network",
    )
    expect((await stored(task.id)).on).toBe(false)
    await patch(task.id, on)
    expect((await patch(task.id, { host_network: false }, EA_AUTH)).status).toBe(403)
    await expect(asAgent(task, async () => updateTask(task.id, { host_network: false }))).rejects.toThrow(
      "Agents cannot change an agent's Host network",
    )
    expect((await stored(task.id)).on).toBe(true)
  })

  it('has no command an agent could propose', async () => {
    const task = await newTask()
    await expect(asAgent(task, async () => proposedChange(task, '/seti:access host_network on'))).rejects.toThrow()
  })

  it('needs the sandbox, Claude Code and Docker off; turning the sandbox off ends it', async () => {
    const outside = await newTask({ sandbox: false })
    expect((await patch(outside.id, { host_network: true, open_reason: 'non_http' })).status).toBe(409)
    const codex = await newTask({ runtime: 'codex' })
    expect((await patch(codex.id, { host_network: true, open_reason: 'non_http' })).status).toBe(409)
    const docker = await newTask()
    await patch(docker.id, { docker: true })
    expect((await patch(docker.id, { host_network: true, open_reason: 'non_http' })).status).toBe(409)
    const open = await newTask()
    await patch(open.id, { host_network: true, open_reason: 'non_http' })
    expect((await patch(open.id, { docker: true })).status).toBe(409)
    expect((await patch(open.id, { sandbox: false })).status).toBe(200)
    expect(await stored(open.id)).toEqual({ on: false, reason: null, note: null })
    expect((await lastChange())?.detail).toMatchObject({ sandbox: false, host_network: false })
  })

  it('changes nothing when one update turns the sandbox off and Host network on', async () => {
    const task = await newTask()
    const both = { sandbox: false, host_network: true, open_reason: 'non_http' }
    expect((await patch(task.id, both)).status).toBe(400)
    expect((await tasks.get(task.id))?.sandbox).toBe(true)
    expect((await stored(task.id)).on).toBe(false)
  })

  it('refuses an internal caller that turns it on without a reason', () => {
    expect(() => hostNetworkChange({ host_network: true })).toThrow('Say why the agent needs Host network')
    expect(hostNetworkChange({ host_network: false })).toEqual({ on: false })
  })

  it("asks the user's word first where this machine answers on its cloud metadata address", async () => {
    const metadata = net.createServer((socket) => socket.end())
    await new Promise<void>((resolve) => metadata.listen(0, '127.0.0.1', resolve))
    process.env.SETI_TEST_METADATA = `127.0.0.1:${String((metadata.address() as AddressInfo).port)}`
    try {
      const task = await newTask()
      const on = { host_network: true, open_reason: 'host_service' }
      const asked = await patch(task.id, on)
      expect(asked.status).toBe(428)
      expect(await asked.json()).toMatchObject({ error: { detail: CLOUD_IDENTITY_ASK } })
      expect((await stored(task.id)).on).toBe(false)
      expect((await patch(task.id, { ...on, cloud_identity_ok: true })).status).toBe(200)
      expect((await lastChange())?.detail).toMatchObject({ host_network: true, cloud: true })
      expect((await tasks.get(task.id))?.cloud_identity_ok).toBe(true)
      await patch(task.id, { host_network: false })
      expect((await patch(task.id, on)).status, 'a plain sign asks again').toBe(428)
    } finally {
      process.env.SETI_TEST_METADATA = ''
      metadata.close()
    }
  })

  it('goes off for every agent when the sandbox goes off on this install, with a line each', async () => {
    const task = await newTask()
    await patch(task.id, { host_network: true, open_reason: 'non_http' })
    const { allowed_domains, hidden_paths } = await sandboxPolicy.get()
    const rest = { allowed_domains, hidden_paths }
    try {
      await saveSandboxPolicy({ ...rest, enabled: false })
      expect((await stored(task.id)).on).toBe(false)
      const notes = (await messages.page(task.id, 5)).messages.map((row) => JSON.stringify(row))
      expect(notes.some((row) => row.includes('Host network off, since the sandbox went off'))).toBe(true)
    } finally {
      await saveSandboxPolicy({ ...rest, enabled: true })
    }
    expect((await stored(task.id)).on).toBe(false)
  })
})
