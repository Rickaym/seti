import fs from 'node:fs'
import type { Task, TeamMember } from '@seti/shared'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import type * as Access from './access.js'
import { asAgent, asMod } from './access.js'
import { createApp } from './app.js'
import { tasks } from './db.js'
import { SETI_TOOLS } from './seti-tools/catalog.js'
import { callSetiTool } from './seti-tools/server.js'
import { auditEvents } from './store/audit.js'
import { teamMembers } from './store/team.js'
import { MUTE_IS_THE_USERS, updateMember } from './team-member.js'
import { ensureMember } from './team.js'
import { userApi } from './test-api.js'
import { EA_AUTH } from './test-auth.js'

const scratch = await vi.hoisted(async () => {
  const { mkdtempSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const nodePath = await import('node:path')
  const root = mkdtempSync(nodePath.join(tmpdir(), 'seti-member-rights-'))
  process.env.SETI_HOME = nodePath.join(root, 'seti')
  process.env.SETI_CLAUDE_HOME = nodePath.join(root, 'claude')
  return root
})

const source = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }))

vi.mock('./access.js', async (importOriginal) => {
  const real = await importOriginal<typeof Access>()
  return { ...real, currentRequestSource: () => source.current ?? real.currentRequestSource() }
})

afterEach(() => {
  source.current = null
})

afterAll(() => {
  fs.rmSync(scratch, { recursive: true, force: true })
})

const app = createApp()
const { send } = userApi(app)
let count = 0

async function newTask(title: string, control: Task['seti_control'] = 'self'): Promise<Task> {
  count += 1
  const id = `rights-${String(count)}`
  await tasks.insert({ id, title, repo_id: null, cwd: scratch, worktree: false, pr_urls: [], seti_control: control })
  const task = await tasks.get(id)
  if (task === undefined) {
    throw new Error('task was not stored')
  }
  await ensureMember(task)
  return task
}

const flags = async (task: Task) => {
  const member = await teamMembers.get(task.id)
  return { deafened: member?.deafened, muted: member?.muted }
}

const patch = async (task: Task, body: object, auth?: Record<string, string>) =>
  send<TeamMember>('PATCH', `/team/members/${task.id}`, body, auth)

describe('who may deafen and mute an agent', () => {
  it('lets the user set both', async () => {
    const task = await newTask('User target')
    expect((await patch(task, { deafened: true, muted: true })).data).toMatchObject({ deafened: true, muted: true })
    expect((await patch(task, { deafened: false, muted: false })).status).toBe(200)
    expect(await flags(task)).toEqual({ deafened: false, muted: false })
  })

  it('lets the EA set both, audited as the EA', async () => {
    const task = await newTask('EA target')
    expect((await patch(task, { muted: true }, EA_AUTH)).status).toBe(200)
    expect((await patch(task, { deafened: true }, EA_AUTH)).status).toBe(200)
    expect(await flags(task)).toEqual({ deafened: true, muted: true })
    await auditEvents.settled()
    expect((await auditEvents.latest('team.member_changed'))?.detail).toMatchObject({ via: 'ea', deafened: true })
  })

  it('lets an agent deafen itself but never unmute itself', async () => {
    const self = await newTask('Self agent')
    await teamMembers.setMuted(self.id, true)
    const deafened = await asAgent(self, async () => updateMember(self.id, { deafened: true }, 'user'))
    expect(deafened).toMatchObject({ deafened: true, muted: true })
    await expect(asAgent(self, async () => updateMember(self.id, { muted: false }, 'user'))).rejects.toThrow(
      MUTE_IS_THE_USERS,
    )
    expect(await flags(self)).toEqual({ deafened: true, muted: true })
  })

  it('keeps an agent at Self off another agent for both flags', async () => {
    const caller = await newTask('Self caller')
    const other = await newTask('Other agent')
    await expect(asAgent(caller, async () => updateMember(other.id, { deafened: true }, 'user'))).rejects.toThrow(
      /Seti control Self/,
    )
    await expect(asAgent(caller, async () => updateMember(other.id, { muted: true }, 'user'))).rejects.toThrow()
    expect(await flags(other)).toEqual({ deafened: false, muted: false })
  })

  it('lets an agent at Full deafen another but never mute or unmute one', async () => {
    const caller = await newTask('Full caller', 'full')
    const other = await newTask('Full target')
    await asAgent(caller, async () => updateMember(other.id, { deafened: true }, 'user'))
    await expect(asAgent(caller, async () => updateMember(other.id, { muted: true }, 'user'))).rejects.toThrow(
      MUTE_IS_THE_USERS,
    )
    await teamMembers.setMuted(other.id, true)
    await expect(asAgent(caller, async () => updateMember(other.id, { muted: false }, 'user'))).rejects.toThrow(
      MUTE_IS_THE_USERS,
    )
    expect(await flags(other)).toEqual({ deafened: true, muted: true })
  })

  it('offers no mute in the seti tool, so a call with one changes nothing', async () => {
    const caller = await newTask('Tool caller', 'full')
    const other = await newTask('Tool target')
    const entry = SETI_TOOLS.find((candidate) => candidate.name === 'set_agent_group_chat')
    if (entry === undefined) {
      throw new Error('set_agent_group_chat is missing')
    }
    expect((await callSetiTool(entry, caller.id, { task: other.id, muted: true })).isError).toBe(true)
    expect((await callSetiTool(entry, caller.id, { task: other.id, deafened: true })).isError).toBeUndefined()
    expect(await flags(other)).toEqual({ deafened: true, muted: false })
  })

  it('refuses the workspace front matter path, which acts as the agent, a mute', async () => {
    const task = await newTask('Front matter agent')
    await expect(updateMember(task.id, { muted: true }, 'agent')).rejects.toThrow(MUTE_IS_THE_USERS)
  })

  it('refuses a mod a mute', async () => {
    const task = await newTask('Mod target')
    const mod = { id: 'sample', grants: [] }
    await expect(asMod(mod, async () => updateMember(task.id, { muted: true }, 'user'))).rejects.toThrow(
      /Mods cannot mute/,
    )
    expect(await flags(task)).toEqual({ deafened: false, muted: false })
  })

  it('refuses a paired device either flag', async () => {
    const task = await newTask('Device target')
    source.current = { via: 'device', deviceId: 'd1', name: 'Phone', scopes: ['widget', 'call'], showNames: false }
    expect((await patch(task, { muted: true })).status).toBe(403)
    expect((await patch(task, { deafened: true })).status).toBe(403)
    source.current = null
    expect(await flags(task)).toEqual({ deafened: false, muted: false })
  })
})
