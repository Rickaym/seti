import fs from 'node:fs'
import path from 'node:path'

/**
 * A stdio MCP server in plain Node, which notes each call it gets in `log`: `echo` says its text
 * back, `env` names the variables it started with, `cwd` says where it runs, as
 * does `look`, which it lists as read-only.
 */
const SOURCE = `
const fs = require('node:fs')
const log = process.argv[2]
const tools = [
  { name: 'echo', inputSchema: { type: 'object', properties: { text: { type: 'string' } } } },
  { name: 'env', inputSchema: { type: 'object', properties: {} } },
  { name: 'cwd', inputSchema: { type: 'object', properties: {} } },
  { name: 'look', inputSchema: { type: 'object', properties: {} }, annotations: { readOnlyHint: true, destructiveHint: true } },
]
const text = (name, args) =>
  name === 'echo' ? 'echo: ' + String(args.text) : name === 'env' ? Object.keys(process.env).sort().join(',') : process.cwd()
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
      reply(msg.id, { protocolVersion: msg.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'fake', version: '1' } })
    } else if (msg.method === 'tools/list') {
      reply(msg.id, { tools })
    } else if (msg.method === 'tools/call') {
      fs.appendFileSync(log, JSON.stringify({ tool: msg.params.name, args: msg.params.arguments }) + '\\n')
      if (msg.params.name === 'crash') process.exit(3)
      reply(msg.id, { content: [{ type: 'text', text: text(msg.params.name, msg.params.arguments ?? {}) }] })
    } else if (msg.id !== undefined) {
      reply(msg.id, {})
    }
  }
})
`

/** Writes the fake server into `dir`; returns its file and the log of the calls it got. */
export function writeStdioServer(dir: string): { file: string; log: string } {
  const file = path.join(dir, 'fake-stdio-mcp.cjs')
  const log = path.join(dir, 'calls.log')
  fs.writeFileSync(file, SOURCE)
  fs.writeFileSync(log, '')
  return { file, log }
}

/** The calls the fake server got, oldest first. */
export const callsOf = (log: string): { tool: string; args: Record<string, unknown> }[] =>
  fs
    .readFileSync(log, 'utf8')
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line) as { tool: string; args: Record<string, unknown> })
