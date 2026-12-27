import fs from 'node:fs'
import path from 'node:path'
import type { Task, TeamMember, TeamStreamEvent } from '@seti/shared'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp } from './app.js'
import { tasks } from './db.js'
import { sendFiles } from './file-handoff.js'
import { SETI_TOOLS } from './seti-tools/catalog.js'
import { callSetiTool } from './seti-tools/server.js'
import { HANDOFF_TOOLS } from './seti-tools/team.js'
import { auditEvents } from './store/audit.js'
import { teamMembers, teamMessages, USER_READER } from './store/team.js'
import { subscribeTeam } from './team-events.js'
import { LEAD_MUTED_TEXT, MUTED_TEXT, MutedRefusal } from './team-mute.js'
import { ensureMember } from './team.js'
import { userApi } from './test-api.js'
import { postAndSettle } from './test-team.js'
import { waitIdle } from './wait-idle.js'
import { workspaceDir } from './workspace/dir.js'

const scratch = await vi.hoisted(async () => {
  const { mkdtempSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const nodePath = await import('node:path')
  const root = mkdtempSync(nodePath.join(tmpdir(), 'seti-team-mute-'))
  process.env.SETI_HOME = nodePath.join(root, 'seti')
  process.env.SETI_CLAUDE_HOME = nodePath.join(root, 'claude')
  return root
})

const sdk = await vi.hoisted(async () => {
  const { FakeSdk, fakeResult } = await import('./fake-sdk.js')
  return new FakeSdk(async function* () {
    await Promise.resolve()
    yield fakeResult()
  })
})

vi.mock('@anthropic-ai/claude-agent-sdk', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  query: sdk.query,
}))

afterAll(() => {
  fs.rmSync(scratch, { recursive: true, force: true })
})

const app = createApp()
const { send } = userApi(app)
let count = 0

interface Agent {
  task: Task
  handle: string
  cwd: string
}

async function newAgent(title: string, control: Task['seti_control'] = 'full', lead?: Agent): Promise<Agent> {
  count += 1
  const id = `mute-${String(count)}`
  const cwd = path.join(scratch, 'work', id)
  fs.mkdirSync(cwd, { recursive: true })
  const delegated = lead === undefined ? {} : { delegated_by: lead.task.id }
  await tasks.insert({
    id,
    title,
    repo_id: null,
    cwd,
    worktree: false,
    pr_urls: [],
    seti_control: control,
    ...delegated,
  })
  const task = await tasks.get(id)
  if (task === undefined) {
    throw new Error('task was not stored')
  }
  return { task, handle: (await ensureMember(task)).handle, cwd }
}

async function tool(caller: Agent, name: string, args: object) {
  const entry = [...SETI_TOOLS, ...HANDOFF_TOOLS].find((candidate) => candidate.name === name)
  if (entry === undefined) {
    throw new Error(`No seti tool ${name}`)
  }
  const result = await callSetiTool(entry, caller.task.id, args)
  return { text: result.content.map((part) => part.text).join(''), isError: 'isError' in result }
}

const newestId = async () => (await teamMessages.list(USER_READER, 1)).at(-1)?.id ?? 0

async function latestRefusal() {
  await auditEvents.settled()
  return auditEvents.latest('team.post_refused')
}

let muted: Agent
let peer: Agent

beforeEach(async () => {
  muted = await newAgent('Muted builder')
  peer = await newAgent('Listening peer')
  await teamMembers.setMuted(muted.task.id, true)
})

describe('a muted agent', () => {
  it('has its public post refused, stored nowhere, and audited without the text', async () => {
    const before = await newestId()
    await expect(postAndSettle({ kind: 'task', taskId: muted.task.id }, 'secret plan @all')).rejects.toThrow(
      MutedRefusal,
    )
    expect(await newestId()).toBe(before)
    const refused = await latestRefusal()
    expect(refused).toMatchObject({ actor: 'agent', subject_id: muted.task.id })
    expect(refused?.detail).toMatchObject({ channel: 'post', to: null, handle: muted.handle })
    expect(JSON.stringify(refused)).not.toContain('secret plan')
  })

  it('has its direct message refused the same way', async () => {
    const before = await newestId()
    const direct = postAndSettle({ kind: 'task', taskId: muted.task.id }, 'psst', { to: `@${peer.handle}` })
    await expect(direct).rejects.toThrow(MUTED_TEXT)
    expect(await newestId()).toBe(before)
    expect((await latestRefusal())?.detail).toMatchObject({ channel: 'direct', to: peer.handle })
  })

  it('hears back a plain result, not an error, from post_team_chat', async () => {
    const before = await newestId()
    const result = await tool(muted, 'post_team_chat', { text: 'done with the build' })
    expect(result).toEqual({ text: MUTED_TEXT, isError: false })
    expect(result.text).toContain('not an error to retry')
    expect(await newestId()).toBe(before)
  })

  it('has its file handoff refused before anything is copied', async () => {
    fs.writeFileSync(path.join(muted.cwd, 'notes.txt'), 'hello')
    const before = await newestId()
    const result = await tool(muted, 'send_file', { to: peer.handle, paths: ['notes.txt'] })
    expect(result).toEqual({ text: MUTED_TEXT, isError: false })
    expect(fs.existsSync(path.join(workspaceDir(peer.task.id), 'inbox', muted.handle))).toBe(false)
    expect(await newestId()).toBe(before)
    expect((await latestRefusal())?.detail).toMatchObject({ channel: 'files', to: peer.handle, files: 1 })
  })

  it('still has files sent for it when the user starts the handoff', async () => {
    fs.writeFileSync(path.join(muted.cwd, 'report.txt'), 'hello')
    const sent = await sendFiles(muted.task, { to: peer.handle, paths: ['report.txt'] }, { actor: 'user' })
    expect(sent.posted.message.author_task_id).toBe(muted.task.id)
    expect(fs.existsSync(path.join(workspaceDir(peer.task.id), 'inbox', muted.handle, 'report.txt'))).toBe(true)
    await waitIdle(peer.task.id)
  })

  it('still receives a mention, while a deafened agent is skipped', async () => {
    const deaf = await newAgent('Deaf reviewer')
    await teamMembers.setDeafened(deaf.task.id, true)
    const posted = await postAndSettle({ kind: 'user' }, `@${muted.handle} @${deaf.handle} status?`)
    const of = (id: string) => posted.deliveries.find((delivery) => delivery.task_id === id)
    expect(of(deaf.task.id)).toMatchObject({ mode: 'skipped', reason: 'deafened' })
    expect(of(muted.task.id)?.mode).not.toBe('skipped')
    await waitIdle(muted.task.id)
  })

  it('covers the workers it started and theirs, which hear why', async () => {
    const worker = await newAgent('Muted worker', 'self', muted)
    const nested = await newAgent('Nested worker', 'full', worker)
    const before = await newestId()
    expect(await tool(nested, 'post_team_chat', { text: 'relay for the lead' })).toEqual({
      text: LEAD_MUTED_TEXT,
      isError: false,
    })
    await expect(postAndSettle({ kind: 'task', taskId: worker.task.id }, 'psst')).rejects.toThrow(LEAD_MUTED_TEXT)
    expect(await newestId()).toBe(before)
    const refused = await latestRefusal()
    expect(refused).toMatchObject({ subject_id: worker.task.id })
    expect(refused?.detail).toMatchObject({ channel: 'post', muted_lead: muted.handle, handle: worker.handle })
    await teamMembers.setMuted(muted.task.id, false)
    expect((await postAndSettle({ kind: 'task', taskId: nested.task.id }, 'free again')).message.text).toBe(
      'free again',
    )
  })

  it('posts again once the user unmutes it', async () => {
    await teamMembers.setMuted(muted.task.id, false)
    const posted = await postAndSettle({ kind: 'task', taskId: muted.task.id }, 'back again')
    expect(posted.message.author_task_id).toBe(muted.task.id)
  })
})

describe('the member route', () => {
  it('sets each flag on its own, audits it and streams both flags', async () => {
    const events: TeamStreamEvent[] = []
    const stop = subscribeTeam((event) => events.push(event))
    const deaf = await send<TeamMember>('PATCH', `/team/members/${peer.task.id}`, { deafened: true })
    expect(deaf.data).toMatchObject({ deafened: true, muted: false })
    await auditEvents.settled()
    expect(await auditEvents.latest('team.member_changed')).toMatchObject({
      actor: 'user',
      subject_id: peer.task.id,
      summary: expect.stringContaining('deafened it in the group chat') as unknown,
      detail: expect.objectContaining({ deafened: true, muted: false }) as unknown,
    })
    const mute = await send<TeamMember>('PATCH', `/team/members/${peer.task.id}`, { muted: true })
    expect(mute.data).toMatchObject({ deafened: true, muted: true })
    await auditEvents.settled()
    expect((await auditEvents.latest('team.member_changed'))?.summary).toContain('muted its posts in the group chat')
    stop()
    const members = events.flatMap((event) => (event.type === 'member' ? [event.member] : []))
    expect(members.map(({ deafened, muted: flag }) => ({ deafened, muted: flag }))).toEqual([
      { deafened: true, muted: false },
      { deafened: true, muted: true },
    ])
  })

  it('refuses a body with neither a handle nor a flag', async () => {
    expect((await send('PATCH', `/team/members/${peer.task.id}`, {})).status).toBe(400)
  })
})
