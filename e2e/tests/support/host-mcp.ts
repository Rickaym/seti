import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { APIRequestContext } from '@playwright/test'
import { editClaudeConfig } from './config-file.js'
import { paths } from './env.js'

/** A stdio MCP server in plain Node: `echo` says its text back, and each call is noted in a log. */
const SOURCE = `
const fs = require('node:fs')
const log = process.argv[2]
const named = process.argv[3] === undefined ? ['echo'] : JSON.parse(process.argv[3])
const plain = { type: 'object', properties: { text: { type: 'string' } } }
const tools = named.map((one) => (typeof one === 'string' ? { name: one, inputSchema: plain } : one))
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

function editConfig(edit: (servers: Record<string, unknown>) => Record<string, unknown>): void {
  editClaudeConfig((config) => ({ ...config, mcpServers: edit({ ...(config.mcpServers as Record<string, unknown>) }) }))
}

/** A stdio server in the user scope of the user's Claude Code config, and the calls it got. */
export interface HostServer {
  name: string
  args: string[]
  /** Adds the entry again if Claude Code wrote the config back without it, as a probe may. */
  ensure: () => void
  calls: () => Record<string, unknown>[]
  remove: (request: APIRequestContext) => Promise<void>
}

/** A tool the fake server lists with its own description, schema and annotations. */
export interface ListedTool {
  name: string
  description: string
  inputSchema: Record<string, unknown>
  annotations?: Record<string, boolean>
}

/** Adds the fake server to the user's config under a name of its own, or the one given. */
export function addHostServer(
  name = `e2e-host-${randomUUID().slice(0, 8)}`,
  tools?: readonly (string | ListedTool)[],
): HostServer {
  const dir = path.join(paths.root, name)
  fs.mkdirSync(dir, { recursive: true })
  const file = path.join(dir, 'server.cjs')
  const log = path.join(dir, 'calls.log')
  fs.writeFileSync(file, SOURCE)
  fs.writeFileSync(log, '')
  const args = tools === undefined ? [file, log] : [file, log, JSON.stringify(tools)]
  const entry = { type: 'stdio', command: process.execPath, args }
  const ensure = () => {
    editConfig((servers) => (name in servers ? servers : { ...servers, [name]: entry }))
  }
  ensure()
  return {
    name,
    args,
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
