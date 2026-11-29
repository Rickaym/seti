import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { APIRequestContext } from '@playwright/test'
import { paths } from './env.js'

/** A stdio MCP server in plain Node: `echo` says its text back, and each call is noted in a log. */
const SOURCE = `
const fs = require('node:fs')
const log = process.argv[2]
const tools = [{ name: 'echo', inputSchema: { type: 'object', properties: { text: { type: 'string' } } } }]
const reply = (id, result) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result }) + '\\n')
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
      reply(msg.id, { protocolVersion: msg.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'e2e', version: '1' } })
    } else if (msg.method === 'tools/list') {
      reply(msg.id, { tools })
    } else if (msg.method === 'tools/call') {
      fs.appendFileSync(log, JSON.stringify(msg.params.arguments) + '\\n')
      reply(msg.id, { content: [{ type: 'text', text: 'echo: ' + String(msg.params.arguments.text) }] })
    } else if (msg.id !== undefined) {
      reply(msg.id, {})
    }
  }
})
`

const configFile = () => path.join(paths.home, '.claude.json')

const LOCK_TRIES = 400
const LOCK_WAIT_MS = 25

/** Runs `fn` while no other worker of this run edits the config through here. */
function locked(fn: () => void): void {
  const lock = `${configFile()}.e2e-lock`
  for (let tries = 0; tries < LOCK_TRIES; tries += 1) {
    let fd: number
    try {
      fd = fs.openSync(lock, 'wx')
    } catch {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, LOCK_WAIT_MS)
      continue
    }
    try {
      fn()
    } finally {
      fs.closeSync(fd)
      fs.rmSync(lock, { force: true })
    }
    return
  }
  throw new Error('another worker held the config lock too long')
}

function editConfig(edit: (servers: Record<string, unknown>) => Record<string, unknown>): void {
  locked(() => {
    writeEdited(edit)
  })
}

function writeEdited(edit: (servers: Record<string, unknown>) => Record<string, unknown>): void {
  const config = fs.existsSync(configFile())
    ? (JSON.parse(fs.readFileSync(configFile(), 'utf8')) as { mcpServers?: Record<string, unknown> })
    : {}
  const servers = edit({ ...config.mcpServers })
  fs.writeFileSync(configFile(), JSON.stringify({ ...config, mcpServers: servers }, null, 2))
}

/** A stdio server in the user scope of the user's Claude Code config, and the calls it got. */
export interface HostServer {
  name: string
  /** Adds the entry again if Claude Code wrote the config back without it, as a probe may. */
  ensure: () => void
  calls: () => Record<string, unknown>[]
  remove: (request: APIRequestContext) => Promise<void>
}

/** Adds the fake server to the user's config under a name of its own. */
export function addHostServer(): HostServer {
  const name = `e2e-host-${randomUUID().slice(0, 8)}`
  const dir = path.join(paths.root, name)
  fs.mkdirSync(dir, { recursive: true })
  const file = path.join(dir, 'server.cjs')
  const log = path.join(dir, 'calls.log')
  fs.writeFileSync(file, SOURCE)
  fs.writeFileSync(log, '')
  const entry = { type: 'stdio', command: process.execPath, args: [file, log] }
  const ensure = () => {
    editConfig((servers) => (name in servers ? servers : { ...servers, [name]: entry }))
  }
  ensure()
  return {
    name,
    ensure,
    calls: () =>
      fs
        .readFileSync(log, 'utf8')
        .split('\n')
        .filter((line) => line !== '')
        .map((line) => JSON.parse(line) as Record<string, unknown>),
    remove: async (request) => {
      await request.put(`/api/mcp/host/${name}`, { data: { on: false } })
      editConfig((servers) => Object.fromEntries(Object.entries(servers).filter(([each]) => each !== name)))
    },
  }
}
