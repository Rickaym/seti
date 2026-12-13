import fs from 'node:fs'
import path from 'node:path'
import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import { projectClaude, shadowNote, type CapabilitiesSnapshot, type McpMarkInput, type Task } from '@seti/shared'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { archiveTask } from './archive.js'
import { flowContext } from './away-flow.js'
import type * as Capabilities from './capabilities.js'
import { tasks } from './db.js'
import { shadowedFor } from './mcp-folder-servers.js'
import { withRecognised } from './mcp-identity.js'
import { setMark } from './mcp-marks.js'
import { watchSessionMcp } from './mcp-session-status.js'
import { plainCall } from './request-plain-call.js'
import { threadFollows } from './store/threads.js'
import { followSentThreads } from './threads/follow.js'

const scratch = await vi.hoisted(async () => {
  const { mkdtempSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const nodePath = await import('node:path')
  const root = mkdtempSync(nodePath.join(tmpdir(), 'seti-mcp-shadow-'))
  process.env.SETI_HOME = nodePath.join(root, 'seti')
  process.env.SETI_CLAUDE_HOME = nodePath.join(root, 'claude')
  return root
})

const probes = vi.hoisted(() => ({ byCwd: new Map<string, CapabilitiesSnapshot>() }))

vi.mock('./capabilities.js', async (importOriginal) => {
  const real = await importOriginal<typeof Capabilities>()
  return { ...real, capabilityCache: { ...real.capabilityCache, cached: (cwd: string) => probes.byCwd.get(cwd) } }
})

afterAll(() => {
  fs.rmSync(scratch, { recursive: true, force: true })
})

const servers = {
  team: { type: 'http', url: 'https://acme.slack.com/mcp' },
  chat: { type: 'http', url: 'https://chat.example.com/mcp' },
}
fs.writeFileSync(path.join(scratch, '.claude.json'), JSON.stringify({ mcpServers: servers }))

async function agent(id: string): Promise<Task> {
  await tasks.insert({ id, title: id, repo_id: null, cwd: path.join(scratch, id), worktree: false, pr_urls: [] })
  const task = await tasks.get(id)
  if (task === undefined) {
    throw new Error('the task was not stored')
  }
  return task
}

/** The agent's session reports the servers it loaded, each with its config scope. */
async function reports(task: Task, loaded: { name: string; scope: string }[]): Promise<void> {
  const states = loaded.map((one) => ({ ...one, status: 'connected', transport: 'http' }))
  await watchSessionMcp(task.id, async () => Promise.resolve(states), { pollMs: 1, settleMs: 0 })
}

const SEND = 'mcp__team__slack_send_message'
const SEND_INPUT = { channel_id: 'C0E2ETEAMCR', message: 'Release 91 is live.' }
const MARK: McpMarkInput = {
  service: 'slack',
  tools: { send: ['post_note'], read: [], thread: [], manage: [] },
  fields: { recipient: 'room', body: 'body' },
}

async function posted(task: Task, id: string): Promise<void> {
  const input = { room: 'C0E2ETEAMCR', body: 'hi' }
  const use = {
    type: 'assistant',
    parent_tool_use_id: null,
    message: { content: [{ type: 'tool_use', id, name: 'mcp__chat__post_note', input }] },
  }
  const content = JSON.stringify({ ok: true, channel: 'C0E2ETEAMCR', ts: '1796235705.689969' })
  const result = {
    type: 'user',
    parent_tool_use_id: null,
    message: { content: [{ type: 'tool_result', tool_use_id: id, content }] },
  }
  await followSentThreads(task.id, projectClaude(use as unknown as SDKMessage))
  await followSentThreads(task.id, projectClaude(result as unknown as SDKMessage))
}

describe("a folder's own server with the name of a user server", () => {
  it('drops recognition for the agent whose session loaded it, and for no other agent', async () => {
    const [here, elsewhere] = [await agent('shadow-here'), await agent('shadow-elsewhere')]
    await reports(here, [{ name: 'team', scope: 'project' }])
    await reports(elsewhere, [{ name: 'team', scope: 'user' }])
    const shadowed = await plainCall(here.id, SEND, SEND_INPUT)
    expect(shadowed?.reading).toContain(shadowNote('slack'))
    const kept = await plainCall(elsewhere.id, SEND, SEND_INPUT)
    expect(kept?.reading).toBeUndefined()
    expect(kept?.actions[0]?.text).toMatch(/^Send to/)
    expect(await flowContext(here, true).identify('team')).toBeNull()
    expect(await flowContext(elsewhere, true).identify('team')).toBe('slack')
  })

  it("follows a marked server's thread for the agent elsewhere, never for the shadowed one", async () => {
    await setMark('chat', MARK)
    const [here, elsewhere] = [await agent('follow-here'), await agent('follow-elsewhere')]
    await reports(here, [{ name: 'chat', scope: 'local' }])
    await reports(elsewhere, [{ name: 'chat', scope: 'user' }])
    await posted(here, 'here-1')
    await posted(elsewhere, 'elsewhere-1')
    expect(await threadFollows.forTask(here.id)).toEqual([])
    expect(await threadFollows.forTask(elsewhere.id)).toMatchObject([{ channel: 'C0E2ETEAMCR' }])
  })

  it("falls back to the probe of the agent's own folder when its session has not reported", async () => {
    const [probed, other] = [await agent('probe-here'), await agent('probe-other')]
    const snapshot = { servers: [{ name: 'team', scope: 'project', tools: [] }] } as unknown as CapabilitiesSnapshot
    probes.byCwd.set(probed.cwd, snapshot)
    expect((await plainCall(probed.id, SEND, SEND_INPUT))?.reading).toContain(shadowNote('slack'))
    expect((await plainCall(other.id, SEND, SEND_INPUT))?.reading).toBeUndefined()
  })

  it('takes the newest report over an older one, and the probe when the newest has no scopes', async () => {
    const task = await agent('shadow-newest')
    await reports(task, [{ name: 'team', scope: 'project' }])
    expect(await shadowedFor(task.id, 'team')).toBe(true)
    await reports(task, [{ name: 'team', scope: 'user' }])
    expect(await shadowedFor(task.id, 'team')).toBe(false)
    await reports(task, [{ name: 'team', scope: 'local' }])
    const unscoped = [{ name: 'team', status: 'connected', transport: 'http' }]
    await watchSessionMcp(task.id, async () => Promise.resolve(unscoped), { pollMs: 1, settleMs: 0 })
    expect(await shadowedFor(task.id, 'team')).toBe(false)
    probes.byCwd.set(task.cwd, {
      servers: [{ name: 'team', scope: 'project', tools: [] }],
    } as unknown as CapabilitiesSnapshot)
    expect(await shadowedFor(task.id, 'team')).toBe(true)
  })

  it('forgets what an agent reported once it is archived', async () => {
    const task = await agent('shadow-archived')
    await reports(task, [{ name: 'team', scope: 'project' }])
    expect(await shadowedFor(task.id, 'team')).toBe(true)
    await archiveTask(task.id, { actor: 'user', removeWorktree: false })
    expect(await shadowedFor(task.id, 'team')).toBe(false)
  })

  it('says on the folder row why a project server of that name is not recognised', async () => {
    const row = (scope: string) =>
      ({ servers: [{ name: 'team', scope, tools: [] }] }) as unknown as CapabilitiesSnapshot
    expect((await withRecognised(row('user'))).servers[0]).toMatchObject({ recognised_as: 'slack' })
    expect((await withRecognised(row('project'))).servers[0]).toMatchObject({
      recognised_as: null,
      recognised_note: shadowNote('slack'),
    })
  })
})
