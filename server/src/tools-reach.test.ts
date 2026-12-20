import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type * as Sdk from '@anthropic-ai/claude-agent-sdk'
import type { CapabilitiesSnapshot, McpServer, Task } from '@seti/shared'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { setTaskAccess } from './agent-access.js'
import { createApp } from './app.js'
import type * as Capabilities from './capabilities.js'
import { setProfileAccess } from './credential-profiles.js'
import { messages, tasks } from './db.js'
import { runTurn, sessionState } from './runner.js'
import { auditEvents } from './store/audit.js'
import { profiles } from './store/credentials.js'
import { mcpDefaults } from './store/mcp.js'
import { setiPlugins } from './store/plugins.js'

/** A turn whose text says `hold` waits until released; every other turn ends at once. */
const sdk = await vi.hoisted(async () => {
  const { FakeSdk, fakeMessage, fakeResult } = await import('./fake-sdk.js')
  const held = { release: (): void => undefined }
  const fake = new FakeSdk(async function* ({ text, signal, session }) {
    const id = session.options.resume ?? `conversation-${text}`
    yield fakeMessage('system', { subtype: 'init', session_id: id, model: 'haiku', permissionMode: 'default' })
    if (text.includes('hold')) {
      await new Promise<void>((resolve) => {
        held.release = resolve
        signal.addEventListener('abort', () => {
          resolve()
        })
      })
    }
    yield fakeResult()
  })
  return { fake, held }
})

vi.mock('@anthropic-ai/claude-agent-sdk', async (importOriginal) => ({
  ...(await importOriginal<typeof Sdk>()),
  query: sdk.fake.query,
}))

const probe = vi.hoisted(() => ({ snapshots: [] as CapabilitiesSnapshot[] }))

vi.mock('./capabilities.js', async (importOriginal) => {
  const actual = await importOriginal<typeof Capabilities>()
  return {
    ...actual,
    capabilityCache: {
      ...actual.capabilityCache,
      all: () => probe.snapshots,
      get: async () => Promise.reject(new Error('no probe')),
    },
  }
})

const server = (name: string): McpServer => ({
  name,
  status: 'connected',
  scope: 'user',
  source: 'user',
  transport: { type: 'http', target: `https://${name}.test/mcp` },
  connector_id: null,
  server_version: null,
  error: null,
  tools: [{ name: 'list_issues', description: '', read_only: true, destructive: false, open_world: false }],
  sign_in: 'none',
})

createApp()

let count = 0
async function newTask(): Promise<Task> {
  const id = `tools-reach-${String(++count)}`
  const fields = { title: id, repo_id: null, cwd: os.tmpdir(), worktree: false, pr_urls: [], sandbox: false }
  await tasks.insert({ id, ...fields })
  const task = await tasks.get(id)
  if (!task) {
    throw new Error('Task was not stored')
  }
  return task
}

const notes = async (taskId: string) =>
  (await messages.page(taskId, 50)).messages.flatMap((row) => (row.kind === 'seti' ? [row.payload] : []))

/** An agent whose open process just finished a turn, so it sits idle with the tracker off. */
async function idleAgent(): Promise<Task> {
  const task = await newTask()
  await runTurn(task.id, 'first')
  await vi.waitFor(() => {
    expect((sdk.fake.last?.prompts ?? []).join('\n')).toContain('first')
    expect(sessionState(task.id).open).toBe(true)
  })
  await vi.waitFor(async () => {
    expect((await tasks.get(task.id))?.session_id).toBe('conversation-first')
  })
  return task
}

const denyRules = (settings: readonly Record<string, unknown>[]) =>
  settings.flatMap((each) => (each.permissions as { deny?: string[] } | undefined)?.deny ?? [])

beforeEach(async () => {
  probe.snapshots = [{ ...snapshotOf([server('tracker')]) }]
  await mcpDefaults.set('tracker', false)
  sdk.fake.mcpStatus = [{ name: 'tracker', status: 'connected', tools: [{ name: 'list_issues' }] }]
})

function snapshotOf(servers: McpServer[]): CapabilitiesSnapshot {
  return {
    cwd: os.homedir(),
    probed_at: new Date().toISOString(),
    duration_ms: 1,
    pending_timed_out: false,
    account: { email: null, organization: null, subscription_type: null, api_provider: null },
    servers,
    skill_groups: [],
    builtin_commands: [],
    subagents: [],
    models: [],
  }
}

describe('a server the user turns on for a running agent', () => {
  it('refreshes inherited MCP access without a new message', async () => {
    const task = await newTask()
    const profile = await profiles.create('Tracker team')
    await tasks.setProfile(task.id, profile.id)
    await runTurn(task.id, 'first')
    await vi.waitFor(async () => {
      expect((await tasks.get(task.id))?.session_id).toBe('conversation-first')
    })
    await setProfileAccess(profile.id, { kind: 'mcp', id: 'tracker', enabled: true })
    await vi.waitFor(
      async () => {
        expect((await notes(task.id)).map((note) => note.error)).toContain(
          'Restarted to load tracker; conversation kept',
        )
      },
      { timeout: 8000 },
    )
    expect(sdk.fake.last?.options.resume).toBe('conversation-first')
  })

  it('restarts an idle process with it, keeping the conversation, and tells both sides once', async () => {
    const task = await idleAgent()
    const before = sdk.fake.sessions.length
    const resumed = (await tasks.get(task.id))?.session_id
    await setTaskAccess(task, { kind: 'mcp', id: 'tracker', enabled: true })
    await vi.waitFor(
      async () => {
        expect(sdk.fake.sessions).toHaveLength(before + 1)
        expect((await notes(task.id)).map((note) => note.error)).toContain(
          'Restarted to load tracker; conversation kept',
        )
      },
      { timeout: 8000 },
    )
    expect(resumed).toBe('conversation-first')
    expect(sdk.fake.last?.options.resume).toBe(resumed)
    await vi.waitFor(async () => {
      const audited = await auditEvents.page({ kind: 'task.tools_reloaded', limit: 5 })
      expect(audited.events.find((e) => e.subject_id === task.id)?.detail).toMatchObject({
        restarted: true,
        turned_on: ['tracker'],
        failed: [],
      })
    })

    await runTurn(task.id, 'next')
    await vi.waitFor(() => {
      expect(sdk.fake.last?.prompts.join('\n')).toContain(
        'The MCP server tracker is on: its tools start with mcp__tracker__ (list_issues).',
      )
    })
  })

  it('waits for a busy agent to finish its turn, then restarts it', async () => {
    const task = await idleAgent()
    await runTurn(task.id, 'hold on')
    await vi.waitFor(() => {
      expect(sdk.fake.last?.current).toContain('hold on')
    })
    const before = sdk.fake.sessions.length
    await setTaskAccess(task, { kind: 'mcp', id: 'tracker', enabled: true })
    await new Promise((resolve) => setTimeout(resolve, 3000))
    expect(sdk.fake.sessions).toHaveLength(before)
    expect(sdk.fake.last?.closed).toBe(false)

    sdk.held.release()
    await vi.waitFor(
      async () => {
        expect(sdk.fake.sessions).toHaveLength(before + 1)
        expect((await notes(task.id)).map((note) => note.error)).toContain(
          'Restarted to load tracker; conversation kept',
        )
      },
      { timeout: 8000 },
    )
  })

  it('says why a server did not connect, to the user and the agent', async () => {
    sdk.fake.mcpStatus = [{ name: 'tracker', status: 'failed', error: 'connection refused' }]
    const task = await idleAgent()
    await setTaskAccess(task, { kind: 'mcp', id: 'tracker', enabled: true })
    await vi.waitFor(
      async () => {
        const note = (await notes(task.id)).find((each) => each.tools !== undefined)
        expect(note?.error).toMatch(/^Restarted to load tracker; conversation kept\. tracker did not connect: /)
        expect(note?.tools).toContain('The MCP server tracker did not connect: ')
        expect(note?.tools).toContain('do not look for another way in')
      },
      { timeout: 8000 },
    )
  })

  it('takes the tools of a server turned off at once, then restarts without it once idle', async () => {
    await mcpDefaults.set('tracker', true)
    const task = await idleAgent()
    await runTurn(task.id, 'hold again')
    await vi.waitFor(() => {
      expect(sdk.fake.last?.current).toContain('hold again')
    })
    const running = sdk.fake.last
    await setTaskAccess(task, { kind: 'mcp', id: 'tracker', enabled: false })
    await vi.waitFor(() => {
      expect(denyRules(running?.flagSettings ?? [])).toContain('mcp__tracker')
    })
    sdk.fake.mcpStatus = []
    sdk.held.release()
    await vi.waitFor(
      async () => {
        expect((await notes(task.id)).map((note) => note.error)).toContain(
          'Restarted to drop tracker; conversation kept',
        )
      },
      { timeout: 8000 },
    )
  })

  it('writes the plain line and restarts nothing for an agent without an open process', async () => {
    const task = await newTask()
    const before = sdk.fake.sessions.length
    await setTaskAccess(task, { kind: 'mcp', id: 'tracker', enabled: true })
    await vi.waitFor(
      async () => {
        expect((await notes(task.id)).map((note) => note.error)).toContain(
          'Turned on MCP server tracker from the next turn',
        )
      },
      { timeout: 8000 },
    )
    expect(sdk.fake.sessions).toHaveLength(before)
  })

  it("loads a plugin into an unsandboxed agent's idle process without a restart", async () => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'reach-plugin-'))
    const plugin = await setiPlugins.create({ name: 'lint-kit', path: folder, version: null, description: '' })
    await setiPlugins.setEnabled(plugin.id, false)
    const task = await idleAgent()
    const before = sdk.fake.sessions.length
    await setTaskAccess(task, { kind: 'plugin', id: plugin.id, enabled: true })
    await vi.waitFor(
      async () => {
        expect((await notes(task.id)).map((note) => note.error)).toContain('lint-kit tools added')
      },
      { timeout: 8000 },
    )
    expect(sdk.fake.sessions).toHaveLength(before)
    expect(sdk.fake.last?.addedPlugins).toEqual([folder])

    await runTurn(task.id, 'after the plugin')
    await vi.waitFor(() => {
      expect(sdk.fake.last?.prompts.join('\n')).toContain('The plugin lint-kit is loaded.')
    })
    expect(sdk.fake.sessions).toHaveLength(before)
  })
})
