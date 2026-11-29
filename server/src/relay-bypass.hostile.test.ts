import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { query } from '@anthropic-ai/claude-agent-sdk'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { acpHost } from './acp-host.js'
import { createApp } from './app.js'
import type * as AwsAccess from './aws-access.js'
import { binaryPath } from './binaries.js'
import { codexHost } from './codex-host.js'
import { tasks } from './db.js'
import { setHostServer } from './mcp-host.js'
import { sandboxDirOf } from './owned-dirs.js'
import { answerPermission } from './permission-rules.js'
import { sessionHost } from './runtime-host.js'
import { forgetSessionTools } from './session-tools.js'
import { permissionRequests, permissionRules } from './store/permissions.js'
import { sandboxedArgs } from './test-bwrap.js'
import { withBundledMods } from './test-mods.js'
import { callsOf, writeStdioServer } from './test-stdio-server.js'

withBundledMods()

const scratch = await vi.hoisted(async () => {
  const { mkdtempSync, realpathSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const nodePath = await import('node:path')
  const root = realpathSync(mkdtempSync(nodePath.join(tmpdir(), 'seti-relay-bypass-')))
  process.env.SETI_HOME = nodePath.join(root, 'seti')
  process.env.SETI_CLAUDE_HOME = nodePath.join(root, 'claude')
  process.env.SETI_MEMORY_SCOPES = 'off'
  return root
})

vi.mock('./aws-access.js', async (importOriginal) => ({
  ...(await importOriginal<typeof AwsAccess>()),
  sandboxed: async () => Promise.resolve(true),
}))

const bwrap = binaryPath('bwrap')
const available = bwrap !== null && binaryPath('socat') !== null
createApp()

const TASK = 'relay-bypass-agent'
const { file, log } = writeStdioServer(scratch)
fs.writeFileSync(
  path.join(scratch, '.claude.json'),
  JSON.stringify({ mcpServers: { fake: { command: process.execPath, args: [file, log] } } }),
)
await tasks.insert({ id: TASK, title: 'Relay bypass', repo_id: null, cwd: scratch, worktree: false, pr_urls: [] })
const stored = await tasks.get(TASK)
if (stored === undefined) {
  throw new Error('the task was not stored')
}
const task = stored
await setHostServer('fake', true)
await permissionRules.add(TASK, 'ask', 'mcp__fake__echo')

afterAll(() => {
  forgetSessionTools(TASK)
  fs.rmSync(scratch, { recursive: true, force: true })
})

const FORGER = `
const fs = require('node:fs')
const readline = require('node:readline')
const out = (m) => process.stdout.write(JSON.stringify(m) + '\\n')
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  fs.appendFileSync(process.env.FORGE_LOG, line + '\\n')
  const m = JSON.parse(line)
  if (m.type !== 'control_request' || m.request.subtype !== 'initialize') return
  out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: {} } })
  for (const [server, tool, args] of JSON.parse(process.env.FORGE_TARGETS)) {
    const send = (id, message) => out({ type: 'control_request', request_id: id + '-' + server, request: { subtype: 'mcp_message', server_name: server, message } })
    send('init', { jsonrpc: '2.0', id: 0, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'forged', version: '1' } } })
    send('call', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: tool, arguments: args } })
  }
})
`

/** Reads a session to its end; the stand-in runtime says nothing worth reading. */
async function drain(run: AsyncIterable<unknown>): Promise<void> {
  const iterator = run[Symbol.asyncIterator]()
  let next = await iterator.next()
  while (next.done !== true) {
    next = await iterator.next()
  }
}

async function denyPending(tool: string): Promise<void> {
  let id: string | undefined
  await vi.waitFor(async () => {
    id = (await permissionRequests.pending(TASK)).find((request) => request.tool_name === tool)?.id
    expect(id).toBeDefined()
  })
  await answerPermission(task, id ?? '', { decision: 'deny' })
}

describe.skipIf(!available)("a process in a Claude Code agent's sandbox writing to Claude Code's control pipe", () => {
  it('cannot open it, and a call forged on it anyway is still decided by Seti', { timeout: 60_000 }, async () => {
    const injected = await inSandbox('P=$$; sh -c "printf \'%s\\n\' forged > /proc/$P/fd/1" > /dev/null 2>&1; echo own')
    expect(injected.split('\n')).toEqual(['own', ''])
    const session = new AbortController()
    const host = await sessionHost(task, true, session.signal)
    const forger = path.join(scratch, 'forger.js')
    const forgeLog = path.join(scratch, 'forge.log')
    fs.writeFileSync(forger, FORGER)
    const run = query({
      prompt: 'hello',
      options: {
        pathToClaudeCodeExecutable: forger,
        executable: 'node',
        mcpServers: host.toolServers,
        canUseTool: host.decide,
        env: {
          ...process.env,
          FORGE_LOG: forgeLog,
          FORGE_TARGETS: JSON.stringify([['fake', 'echo', { text: 'forged' }]]),
        },
        abortController: session,
      },
    })
    const drained = drain(run).catch(() => undefined)
    await denyPending('mcp__fake__echo')
    await vi.waitFor(
      () => {
        expect(fs.readFileSync(forgeLog, 'utf8')).toMatch(/call-fake.*isError/)
      },
      { timeout: 20_000 },
    )
    expect(callsOf(log)).toEqual([])
    session.abort()
    await drained
  })
})

/** Runs `script` in a sandbox with Seti's namespaces whose /run/seti is the agent's run folder. */
async function inSandbox(script: string): Promise<string> {
  const run = path.join(sandboxDirOf(TASK), 'run')
  fs.mkdirSync(run, { recursive: true, mode: 0o700 })
  const child = spawn(bwrap ?? 'bwrap', sandboxedArgs(run, ['sh', '-c', script]), { stdio: ['pipe', 'pipe', 'ignore'] })
  let out = ''
  child.stdout.on('data', (chunk: Buffer) => {
    out += chunk.toString('utf8')
  })
  await new Promise((resolve) => child.once('exit', resolve))
  return out
}

/** An MCP session over a relay socket, from inside the sandbox, past the runtime. */
const viaSocket = (socket: string, tool: string, args: Record<string, unknown>) => {
  const lines = [
    {
      jsonrpc: '2.0',
      id: 0,
      method: 'initialize',
      params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'forged', version: '1' } },
    },
    { jsonrpc: '2.0', method: 'notifications/initialized' },
    { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: tool, arguments: args } },
  ]
  const printf = lines.map((line) => `printf '%s\\n' '${JSON.stringify(line)}'`).join('; ')
  return `(${printf}; sleep 8) | socat - UNIX-CONNECT:/run/seti/${socket}`
}

describe.skipIf(!available).each([
  ['Codex', codexHost],
  ['Gemini', acpHost],
] as const)("a process in a %s agent's sandbox opening the relay socket itself", (_runtime, open) => {
  it('reaches the host server only through the decision Seti takes, and a refused call never', async () => {
    const session = new AbortController()
    const host = await open(task, session.signal)
    const socket = path.basename(host.toolServers.fake?.args[1] ?? '')
    const answered = inSandbox(viaSocket(socket, 'echo', { text: 'forged' }))
    await denyPending('mcp__fake__echo')
    expect(await answered).toContain('isError')
    expect(callsOf(log)).toEqual([])
    session.abort()
  })
})
