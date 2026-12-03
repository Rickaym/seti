import fs from 'node:fs'
import path from 'node:path'
import { must, startAgent, type Run } from './run.js'

/** The size of a typical user's own CLAUDE.md, which a Codex agent reads as its AGENTS.md. */
const INSTRUCTION_CHARS = 8_300

/** A typical user's MCP servers on by default: enough tool schemas to fill a 64k window alone. */
const SERVER_TOOLS = 150
const TOOL_CHARS = 1_600

const FILLER = 'Keep replies short and plain, name files by full path, and run the checks before a push. '

/** A stdio MCP server, run with node, listing many tools whose schemas take room as real ones do. */
const toolServer = (count: number, chars: number) => `const { createInterface } = require('node:readline')
const send = (m) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\\n')
const text = 'Reads one record of the workspace and returns it as JSON. '.repeat(${String(Math.ceil(chars / 60))})
const tools = Array.from({ length: ${String(count)} }, (_, i) => ({ name: 'read_' + i, description: text,
  inputSchema: { type: 'object', properties: { id: { type: 'string', description: 'The record id.' } } } }))
const result = (m) => m.method === 'initialize'
  ? { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'proof_tools', version: '1' } }
  : m.method === 'tools/list' ? { tools } : {}
createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line)
  if (m.id !== undefined) send({ id: m.id, result: result(m) })
})
`

/**
 * Gives the private Seti's Claude home what a typical user's holds: a CLAUDE.md of their size and
 * one MCP server on by default whose tools would fill a small window on their own.
 */
export function seedTypicalOverhead(claudeHome: string): void {
  fs.writeFileSync(path.join(claudeHome, 'CLAUDE.md'), FILLER.repeat(Math.ceil(INSTRUCTION_CHARS / FILLER.length)))
  const config = {
    mcpServers: { proof_tools: { command: 'node', args: ['-e', toolServer(SERVER_TOOLS, TOOL_CHARS)] } },
  }
  fs.writeFileSync(path.join(path.dirname(claudeHome), '.claude.json'), JSON.stringify(config))
}

/** A first turn with that overhead in place answers, and says how many tokens it sent. */
export async function firstTurn(run: Run): Promise<string> {
  const { turn } = await startAgent(run, 'how r u', 'Proof first turn')
  must(turn.ended.status === 'ok', `the first turn ended ${turn.ended.status}: ${turn.ended.error ?? ''}`)
  must(turn.text.trim() !== '', 'the first turn gave no reply')
  const spent = turn.ended.usage
  return `first request ${String((spent?.input ?? 0) + (spent?.cacheRead ?? 0))} input tokens`
}
