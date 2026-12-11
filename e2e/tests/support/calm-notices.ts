import { randomUUID } from 'node:crypto'
import { openSeedDb } from './db.js'
import { paths } from './env.js'

const SESSION = 'calm-notices-session'

/** What the seeded chat of notices says, in transcript order. */
export const CALM_NOTICES = {
  prompt: 'The checkout page shows a 502 after the deploy.',
  reply: 'The screenshot shows a 502 from the payments proxy.',
  host: 'metrics.example.net',
  failedCommand: 'pnpm test orders',
  subagent: 'Read the proxy logs',
  error: 'Claude Code exited with code 1 after an API error (overloaded).',
} as const

const sdk = (payload: Record<string, unknown>) => ({ session_id: SESSION, uuid: randomUUID(), ...payload })

const assistant = (content: unknown[]) =>
  sdk({
    type: 'assistant',
    parent_tool_use_id: null,
    message: { id: randomUUID(), type: 'message', role: 'assistant', model: 'claude', content },
  })

const result = (id: string, content: string, isError = false) =>
  sdk({
    type: 'user',
    parent_tool_use_id: null,
    message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content, is_error: isError }] },
  })

const FALLBACK = {
  type: 'system',
  subtype: 'model_refusal_fallback',
  trigger: 'refusal',
  direction: 'retry',
  scope: 'session',
  original_model: 'claude-opus-5-5',
  fallback_model: 'claude-sonnet-5',
  request_id: 'req_calm_notices',
  api_refusal_category: 'cyber',
  api_refusal_explanation: 'The request looked like security work.',
  api_refusal_cyber_verification: { type: 'inactive' },
  retracted_message_uuids: [],
  refused_user_message_uuid: null,
  content: 'Safeguards flagged this session.',
}

function rows(): [string, unknown][] {
  return [
    ['prompt', { text: CALM_NOTICES.prompt }],
    [
      'sdk',
      sdk({
        type: 'system',
        subtype: 'compact_boundary',
        compact_metadata: { trigger: 'auto', pre_tokens: 182_000, post_tokens: 24_000 },
      }),
    ],
    ['sdk', assistant([{ type: 'text', text: CALM_NOTICES.reply }])],
    ['sdk', sdk(FALLBACK)],
    ['seti', { error: `Sandbox refused ${CALM_NOTICES.host}`, refused_host: CALM_NOTICES.host, refused_count: 3 }],
    [
      'sdk',
      assistant([
        { type: 'tool_use', id: 'toolu_calm_fail', name: 'Bash', input: { command: CALM_NOTICES.failedCommand } },
      ]),
    ],
    ['sdk', result('toolu_calm_fail', 'Exit code 1\nFAIL test/orders.test.ts > keeps page=2 working', true)],
    [
      'sdk',
      assistant([
        {
          type: 'tool_use',
          id: 'toolu_calm_agent',
          name: 'Agent',
          input: { description: CALM_NOTICES.subagent, subagent_type: 'general-purpose', prompt: 'Read the logs.' },
        },
      ]),
    ],
    ['sdk', result('toolu_calm_agent', 'The proxy times out after 10 s.')],
  ]
}

/** An agent whose turn failed after a compaction, a fallback, a refused host and a failed call. */
export async function seedCalmNotices(title: string): Promise<string> {
  const db = openSeedDb()
  const id = randomUUID()
  const start = Date.now() - 10 * 60_000
  await db.idleTask(id, title, paths.checkout, { at: new Date(start).toISOString(), status: 'error' })
  await db.run('UPDATE task SET last_error = ? WHERE id = ?', CALM_NOTICES.error, id)
  for (const [index, [kind, payload]] of rows().entries()) {
    await db.message(id, kind, JSON.stringify(payload), new Date(start + index * 2000).toISOString())
  }
  await db.close()
  return id
}
