import { randomUUID } from 'node:crypto'
import { openSeedDb } from './db.js'
import { paths } from './env.js'
import { unique } from './fixtures.js'

/** The folder outside its own that the planted agent read, which the list offers to add. */
export const READ_FOLDER = '/srv/e2e-moving-data'

/** One tool call as Claude Code stores it, so the scan reads it as the agent's. */
function toolCall(id: string, name: string, input: Record<string, unknown>): string {
  return JSON.stringify({
    type: 'assistant',
    session_id: '6a58e9d6-6259-4ddf-9dd5-8807e5dde609',
    uuid: randomUUID(),
    parent_tool_use_id: null,
    message: {
      id: `msg_${id}`,
      type: 'message',
      role: 'assistant',
      model: 'claude-opus-5-5',
      content: [{ type: 'tool_use', id: `toolu_${id}`, name, input }],
      stop_reason: null,
      usage: { input_tokens: 2, output_tokens: 16 },
    },
  })
}

/**
 * An idle agent with its sandbox off whose transcript ran Docker, read a folder outside its own
 * and called a SIP tool, so the access dialog lists what would change in the sandbox.
 */
export async function agentOutsideSandbox(title: string): Promise<string> {
  const db = openSeedDb()
  const id = randomUUID()
  const at = new Date().toISOString()
  await db.idleTask(id, unique(title), paths.checkout, { at, sandbox: false })
  await db.message(id, 'sdk', toolCall('m1', 'Bash', { command: 'docker compose ps' }), at)
  await db.message(id, 'sdk', toolCall('m2', 'Read', { file_path: `${READ_FOLDER}/report.csv` }), at)
  await db.message(id, 'sdk', toolCall('m3', 'Bash', { command: 'sipp -sn uac 10.0.0.5' }), at)
  await db.close()
  return id
}
