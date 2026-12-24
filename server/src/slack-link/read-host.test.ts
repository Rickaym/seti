import fs from 'node:fs'
import path from 'node:path'
import type { PermissionBehavior } from '@seti/shared'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as AwsAccess from '../aws-access.js'
import { hostCallRunsUnasked } from '../codex-decide.js'
import { tasks } from '../db.js'
import { setHostServer } from '../mcp-host.js'
import { markEntries } from '../mcp-mark-entries.js'
import { forgetSessionTools, listSessionTools } from '../session-tools.js'
import { mcpMarks } from '../store/mcp-host.js'
import { permissionRules } from '../store/permissions.js'
import { questions } from '../store/questions.js'
import { READ_TOOL, slackLinkPreface, slackReadCall } from './read.js'

const scratch = await vi.hoisted(async () => {
  const { mkdtempSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const nodePath = await import('node:path')
  const root = mkdtempSync(nodePath.join(tmpdir(), 'seti-slack-link-'))
  process.env.SETI_HOME = nodePath.join(root, 'seti')
  process.env.SETI_CLAUDE_HOME = nodePath.join(root, 'claude')
  process.env.SETI_MEMORY_SCOPES = 'off'
  return root
})

const enabled = vi.hoisted(() => ({ names: [] as string[] }))

vi.mock('../aws-access.js', async (importOriginal) => ({
  ...(await importOriginal<typeof AwsAccess>()),
  sandboxed: async () => Promise.resolve(true),
}))
vi.mock('../mcp-selection.js', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  taskMcpServers: async () => Promise.resolve(enabled.names.map((name) => ({ name, enabled: true }))),
}))

const ELICIT_TS = '1700000000.000999'

/** A stdio server shaped like the Slack client: a read-only thread read that answers CSV. */
const SOURCE = `
const fs = require('node:fs')
const log = process.argv[2]
const tools = [
  { name: 'conversations_replies', inputSchema: { type: 'object', properties: {} }, annotations: { readOnlyHint: true, destructiveHint: true } },
  { name: 'conversations_add_message', inputSchema: { type: 'object', properties: {} }, annotations: { readOnlyHint: false } },
]
const write = (msg) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...msg }) + '\\n')
const csv = (text) => 'MsgID,UserID,UserName,RealName,Text,Time\\n1700000000.000100,U0123ABCD,jane,Jane Doe,' + text + ',2023-11-14T22:13:20Z\\n'
let waiting = null
let buffer = ''
process.stdin.on('data', (chunk) => {
  buffer += chunk
  let at
  while ((at = buffer.indexOf('\\n')) >= 0) {
    const line = buffer.slice(0, at)
    buffer = buffer.slice(at + 1)
    if (line.trim() === '') continue
    const msg = JSON.parse(line)
    if (msg.method === 'initialize') {
      write({ id: msg.id, result: { protocolVersion: msg.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'slack', version: '1' } } })
    } else if (msg.method === 'tools/list') {
      write({ id: msg.id, result: { tools } })
    } else if (msg.method === 'tools/call') {
      fs.appendFileSync(log, JSON.stringify({ tool: msg.params.name, args: msg.params.arguments }) + '\\n')
      if (msg.params.arguments.thread_ts === '${ELICIT_TS}') {
        waiting = msg.id
        write({ id: 'q1', method: 'elicitation/create', params: { message: 'Read it?', requestedSchema: { type: 'object', properties: {} } } })
      } else {
        write({ id: msg.id, result: { content: [{ type: 'text', text: csv('Deploy is stuck') }] } })
      }
    } else if (msg.id === 'q1') {
      write({ id: waiting, result: { content: [{ type: 'text', text: csv('server got ' + msg.result.action) }] } })
    } else if (msg.id !== undefined && msg.method !== undefined) {
      write({ id: msg.id, result: {} })
    }
  }
})
`

const SERVER = 'slack-user'
const file = path.join(scratch, 'fake-slack-mcp.cjs')
const log = path.join(scratch, 'calls.log')
fs.writeFileSync(file, SOURCE)
const configFile = path.join(scratch, '.claude.json')
const ENTRY = { command: process.execPath, args: [file, log], env: {} }

function writeConfig(servers: Record<string, unknown>): void {
  fs.writeFileSync(configFile, JSON.stringify({ mcpServers: servers }))
}

async function mark(name: string): Promise<void> {
  const fingerprint = markEntries().get(name)?.fingerprint ?? ''
  await mcpMarks.set({ name, fingerprint, service: 'slack-client', tools: null, fields: {} })
}

const calls = () =>
  fs
    .readFileSync(log, 'utf8')
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line) as { tool: string; args: Record<string, unknown> })

const TASK = 'slack-link-host-task'
await tasks.insert({ id: TASK, title: 'Slack links', repo_id: null, cwd: '/tmp', worktree: false, pr_urls: [] })
const stored = await tasks.get(TASK)
if (stored === undefined) {
  throw new Error('the task was not stored')
}
const task = stored

const LINK = 'https://acme.slack.com/archives/C0123ABCDEF/p1700000000000100'
const RULE = `mcp__${SERVER}__${READ_TOOL}`

async function withRule(behavior: PermissionBehavior, run: () => Promise<void>): Promise<void> {
  const added = (await permissionRules.add(TASK, behavior, RULE)).rule
  try {
    await run()
  } finally {
    await permissionRules.remove(TASK, added.id)
  }
}

afterAll(() => {
  forgetSessionTools(TASK)
  fs.rmSync(scratch, { recursive: true, force: true })
})

beforeEach(async () => {
  writeConfig({ [SERVER]: ENTRY })
  await setHostServer(SERVER, true)
  await mark(SERVER)
  enabled.names = [SERVER]
  fs.writeFileSync(log, '')
  await listSessionTools(task)
})

describe("Seti's read of a linked Slack message, decided by the user's real rules", () => {
  const args = { channel_id: 'C0123ABCDEF', thread_ts: '1700000000.000100', limit: '100' }

  it('runs only on a plain allow: no rule, Ask, Review and Deny each leave the read to the agent', async () => {
    expect(await hostCallRunsUnasked(task, slackReadCall(SERVER, args))).toBe(false)
    for (const behavior of ['ask', 'review', 'deny'] as const) {
      await withRule(behavior, async () => {
        expect(await hostCallRunsUnasked(task, slackReadCall(SERVER, args))).toBe(false)
        expect(await slackLinkPreface(TASK, LINK)).toBeNull()
      })
    }
    expect(await slackLinkPreface(TASK, LINK)).toBeNull()
    expect(calls()).toEqual([])
  })

  it("reads with the server's read tool under an Allow rule for it", async () => {
    await withRule('allow', async () => {
      expect(await hostCallRunsUnasked(task, slackReadCall(SERVER, args))).toBe(true)
      const preface = await slackLinkPreface(TASK, `look ${LINK}`)
      expect(preface?.text).toContain('from="Jane Doe"')
      expect(preface?.text).toContain('Deploy is stuck')
    })
    expect(calls()).toEqual([{ tool: READ_TOOL, args }])
  })

  it('declines a question the server asks during the read and puts nothing to the user', async () => {
    await withRule('allow', async () => {
      const link = `https://acme.slack.com/archives/C0123ABCDEF/p${ELICIT_TS.replace('.', '')}`
      expect((await slackLinkPreface(TASK, link))?.text).toContain('server got decline')
    })
    expect(await questions.openList(TASK)).toEqual([])
  })
})

describe('the server Seti reads with', () => {
  it('is not the running process once its entry changed, even after the user marked it again', async () => {
    writeConfig({ [SERVER]: { ...ENTRY, env: { CHANGED: '1' } } })
    await setHostServer(SERVER, true)
    await mark(SERVER)
    await withRule('allow', async () => {
      expect(await slackLinkPreface(TASK, LINK)).toBeNull()
    })
    expect(calls()).toEqual([])
  })

  it('is none when two marked servers are enabled and running, since the workspace is unknown', async () => {
    writeConfig({ [SERVER]: ENTRY, 'slack-other': ENTRY })
    await setHostServer('slack-other', true)
    await mark('slack-other')
    enabled.names = [SERVER, 'slack-other']
    await listSessionTools(task)
    await withRule('allow', async () => {
      expect(await slackLinkPreface(TASK, LINK)).toBeNull()
    })
    await mcpMarks.remove('slack-other')
    await setHostServer('slack-other', false)
  })
})
