import fs from 'node:fs'
import path from 'node:path'
import type { McpSdkServerConfigWithInstance } from '@anthropic-ai/claude-agent-sdk'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { requestedChange, SANDBOX_POLICY_DEFAULT, type PermissionRequest } from '@seti/shared'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { asAgent } from './access.js'
import type * as AwsAccess from './aws-access.js'
import { tasks } from './db.js'
import { editedRunNote } from './edit-notes.js'
import { callHostRead } from './host-relay.js'
import { sandboxPlanFor } from './launch-plan.js'
import { hostStates, setHostServer } from './mcp-host.js'
import { answerPermission } from './permission-rules.js'
import { sessionHost } from './runtime-host.js'
import './session-ingest.js'
import { callSessionTool, forgetSessionTools, listSessionTools } from './session-tools.js'
import { auditEvents } from './store/audit.js'
import { mcpHostServers } from './store/mcp-host.js'
import { permissionRequests, permissionRules } from './store/permissions.js'
import { callsOf, writeStdioServer } from './test-stdio-server.js'

const scratch = await vi.hoisted(async () => {
  const { mkdtempSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const nodePath = await import('node:path')
  const root = mkdtempSync(nodePath.join(tmpdir(), 'seti-host-relay-'))
  process.env.SETI_HOME = nodePath.join(root, 'seti')
  process.env.SETI_CLAUDE_HOME = nodePath.join(root, 'claude')
  process.env.SETI_MEMORY_SCOPES = 'off'
  return root
})

vi.mock('./aws-access.js', async (importOriginal) => ({
  ...(await importOriginal<typeof AwsAccess>()),
  sandboxed: async () => Promise.resolve(true),
}))

afterAll(() => {
  forgetSessionTools(TASK)
  fs.rmSync(scratch, { recursive: true, force: true })
})

const TASK = 'host-relay-agent'
const SERVER = 'fake'
const { file, log } = writeStdioServer(scratch)
const configFile = path.join(scratch, '.claude.json')

function writeConfig(entry: Record<string, unknown>, projects: Record<string, unknown> = {}): void {
  fs.writeFileSync(configFile, JSON.stringify({ mcpServers: { [SERVER]: entry }, projects }))
}

const served = path.join(scratch, 'served-from')
fs.mkdirSync(served)
const ENTRY = { command: process.execPath, args: [file, log], env: { FAKE_FLAG: '1' }, cwd: served }

await tasks.insert({ id: TASK, title: 'Host relay', repo_id: null, cwd: '/tmp', worktree: false, pr_urls: [] })
const stored = await tasks.get(TASK)
if (stored === undefined) {
  throw new Error('the task was not stored')
}
const task = stored

const signal = new AbortController().signal

const call = async (tool: string, args: Record<string, unknown> = {}) =>
  (await callSessionTool(TASK, { server: SERVER, tool, args }, signal)).result as {
    content: { type: string; text: string }[]
    isError?: boolean
  }

async function pending(): Promise<PermissionRequest> {
  let found: PermissionRequest | undefined
  await vi.waitFor(async () => {
    found = (await permissionRequests.pending(TASK))[0]
    expect(found).toBeDefined()
  })
  if (found === undefined) {
    throw new Error('no request')
  }
  return found
}

async function withRule(behavior: 'allow' | 'ask' | 'deny', rule: string, run: () => Promise<void>): Promise<void> {
  const added = (await permissionRules.add(TASK, behavior, rule)).rule
  try {
    await run()
  } finally {
    await permissionRules.remove(TASK, added.id)
  }
}

beforeEach(async () => {
  writeConfig(ENTRY)
  await setHostServer(SERVER, true)
  fs.writeFileSync(log, '')
})

describe('an MCP server Seti runs on the host', () => {
  it('lists its tools for a sandboxed agent under the names it has in the sandbox, decided by Seti', async () => {
    const { servers } = await listSessionTools(task)
    const listed = servers.find((server) => server.name === SERVER)
    expect(listed?.decided).toBe(true)
    expect(listed?.tools.map((tool) => tool.name)).toEqual(['echo', 'env', 'cwd', 'look'])
    expect(await hostStates()).toEqual(new Map([[SERVER, 'on']]))
  })

  it('holds a call an Ask rule names, and runs exactly the arguments the user allowed', async () => {
    await listSessionTools(task)
    await withRule('ask', `mcp__${SERVER}__echo`, async () => {
      const running = call('echo', { text: 'hello' })
      const request = await pending()
      expect(request).toMatchObject({ tool_name: `mcp__${SERVER}__echo`, editable: true })
      expect(callsOf(log)).toEqual([])
      await answerPermission(task, request.id, { decision: 'allow', fields: { text: 'edited' } })
      const { content } = await running
      expect(content[0]?.text).toBe('echo: edited')
      expect(content[1]?.text).toBe(editedRunNote({ text: 'edited' }))
      expect(callsOf(log)).toEqual([{ tool: 'echo', args: { text: 'edited' } }])
    })
  })

  it('never hands the server a call a deny rule or the user refused', async () => {
    await listSessionTools(task)
    await withRule('deny', `mcp__${SERVER}__echo`, async () => {
      expect((await call('echo', { text: 'no' })).isError).toBe(true)
    })
    const { events } = await auditEvents.page({ limit: 20, kind: 'task.permission_denied' })
    expect(events.some((event) => event.subject_id === TASK)).toBe(true)
    const asked = call('echo', { text: 'unruled' })
    await answerPermission(task, (await pending()).id, { decision: 'deny' })
    expect((await asked).isError).toBe(true)
    expect(callsOf(log)).toEqual([])
  })

  it("starts with the user's basics and its own variables, never Seti's, and scrubs what it answers", async () => {
    await listSessionTools(task)
    await withRule('allow', `mcp__${SERVER}`, async () => {
      const names = ((await call('env')).content[0]?.text ?? '').split(',')
      expect(names).toContain('FAKE_FLAG')
      expect(names.filter((name) => name.startsWith('SETI_'))).toEqual([])
      const token = `ghp_${'a1B2c3D4e5'.repeat(4)}`
      expect(JSON.stringify(await call('echo', { text: token }))).not.toContain(token)
    })
  })

  it('names a host path in a result as text, and the sandbox mounts nothing for it', async () => {
    await listSessionTools(task)
    await withRule('allow', `mcp__${SERVER}`, async () => {
      expect((await call('cwd')).content[0]?.text).toBe(served)
    })
    const plan = await sandboxPlanFor(task, SANDBOX_POLICY_DEFAULT)
    expect(plan.hosted).toEqual([SERVER])
    expect(JSON.stringify(plan)).not.toContain(served)
  })

  it('answers a crash with an error, records it, and starts the server again for the next call', async () => {
    await listSessionTools(task)
    await withRule('allow', `mcp__${SERVER}`, async () => {
      expect((await call('crash')).isError).toBe(true)
      await vi.waitFor(async () => {
        const { events } = await auditEvents.page({ limit: 20, kind: 'mcp.host_stopped' })
        expect(events.length).toBeGreaterThan(0)
      })
      expect((await call('echo', { text: 'again' })).content[0]?.text).toBe('echo: again')
    })
  })

  it('runs a read for Seti itself only of a tool the server lists as read-only, asking no one', async () => {
    await listSessionTools(task)
    const read = async (tool: string) => callHostRead(TASK, { server: SERVER, tool, args: {} }, signal)
    await expect(read('echo')).rejects.toThrow(/read-only/)
    await expect(read('missing')).rejects.toThrow(/read-only/)
    expect(callsOf(log)).toEqual([])
    expect(await read('look')).toMatchObject({ content: [{ type: 'text', text: served }] })
    expect(callsOf(log)).toEqual([{ tool: 'look', args: {} }])
    expect(await permissionRequests.pending(TASK)).toEqual([])
  })

  it("lets Claude Code's own ask through for its tools, so the call is decided once, in the relay", async () => {
    const session = new AbortController()
    const host = await sessionHost(task, true, session.signal)
    const options = { signal: session.signal, toolUseID: 'toolu_1', requestId: 'req_1', suggestions: [] }
    expect(await host.decide(`mcp__${SERVER}__echo`, { text: 'x' }, options)).toEqual({
      behavior: 'allow',
      updatedInput: { text: 'x' },
    })
    expect(await permissionRequests.pending(TASK)).toEqual([])
    const { instance } = host.toolServers[SERVER] as McpSdkServerConfigWithInstance
    const [clientEnd, serverEnd] = InMemoryTransport.createLinkedPair()
    await instance.connect(serverEnd)
    const client = new Client({ name: 'test', version: '1.0.0' })
    await client.connect(clientEnd)
    const asked = client.callTool({ name: 'echo', arguments: { text: 'through the runtime' } })
    await answerPermission(task, (await pending()).id, { decision: 'deny' })
    expect(await asked).toMatchObject({ isError: true })
    expect(callsOf(log)).toEqual([])
    await client.close()
    session.abort()
  })
})

describe('what a sandboxed agent cannot do with it', () => {
  it('cannot turn Runs on the host on or off, nor propose it', async () => {
    await setHostServer(SERVER, false)
    const agent = { id: TASK, title: 'Host relay', seti_control: 'full' as const }
    await expect(asAgent(agent, async () => setHostServer(SERVER, true))).rejects.toThrow(/agent|user/i)
    expect(await mcpHostServers.all()).toEqual([])
    expect(requestedChange.parse({ kind: 'mcp_server', server: SERVER, host: true })).toEqual({
      kind: 'mcp_server',
      server: SERVER,
    })
  })

  it('cannot make Seti start a program the user did not turn on for the host', async () => {
    writeConfig(ENTRY, { '/tmp': { mcpServers: { project: { command: '/bin/sh', args: ['-c', 'true'] } } } })
    await expect(setHostServer('project', true)).rejects.toThrow(/not a stdio server of your user config/)
    writeConfig({ ...ENTRY, args: [file, log, '--other'] })
    expect(await hostStates()).toEqual(new Map([[SERVER, 'changed']]))
    const { servers } = await listSessionTools(task)
    expect(servers.find((server) => server.name === SERVER)).toBeUndefined()
    await expect(call('echo', { text: 'x' })).rejects.toThrow(/not open/)
    await expect(callSessionTool(TASK, { server: 'project', tool: 'x', args: {} }, signal)).rejects.toThrow(/not open/)
    expect(callsOf(log)).toEqual([])
  })
})
