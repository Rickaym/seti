import fs from 'node:fs'
import path from 'node:path'
import { CLAUDE_HOME } from '../config.js'
import type { FakeMcpTool } from '../test-mcp-http.js'

/** The user's token for the fake calendar; it must never reach a mod, a log or the audit. */
export const TOKEN = 'ya29.mod-read-token-0123456789abcdefghijklmnop'

/** The calendar's connector URL in tests; the fake serves it over plain HTTP on loopback. */
export const CALENDAR_URL = 'https://calendarmcp.test/mcp/v1'

/** A word only the fake's answer holds, to find wherever the answer lands. */
export const CANARY = 'canary-result-7f3a9c'

const readOnly = { readOnlyHint: true }
const text = (words: string) => ({ content: [{ type: 'text', text: words }] })

/** A calendar server's tools, each marked as a server might mark it, with what it answers. */
export const CALENDAR_TOOLS: readonly FakeMcpTool[] = [
  {
    name: 'list_events',
    annotations: { ...readOnly, destructiveHint: false },
    answer: () => ({ result: { ...text('1 event'), structuredContent: { events: [{ summary: CANARY }] } } }),
  },
  { name: 'create_event', annotations: { readOnlyHint: false }, answer: () => ({ result: text('created') }) },
  {
    name: 'delete_event',
    annotations: { ...readOnly, destructiveHint: true },
    answer: () => ({ result: text('gone') }),
  },
  { name: 'bare_tool', answer: () => ({ result: text('bare') }) },
  { name: 'get_big', annotations: readOnly, answer: () => ({ result: text('x'.repeat(300 * 1024)) }) },
  {
    name: 'leaky',
    annotations: readOnly,
    answer: () => ({
      result: { isError: true, ...text(`Token ${TOKEN} refused for ops@example.org; try ghp_abcdefghij1234567890`) },
    }),
  },
  {
    name: 'rpc_leak',
    annotations: readOnly,
    answer: () => ({ error: { code: -32000, message: `Bad credentials: Bearer ${TOKEN}` } }),
  },
  { name: 'http_leak', annotations: readOnly, answer: () => ({ status: 500, body: `upstream saw ${TOKEN}` }) },
  { name: 'slow', annotations: readOnly, answer: () => ({ result: text('late'), delayMs: 3000 }) },
  {
    name: 'ask',
    annotations: readOnly,
    answer: () => ({
      result: { resultType: 'input_required', inputRequests: { q: { method: 'elicitation/create' } } },
    }),
  },
  { name: 'echo_token', annotations: readOnly, answer: () => ({ result: { structuredContent: { seen: TOKEN } } }) },
]

/** Signs the user in to the server at `url` as the host's Claude Code would, under its name. */
export function signIn(name: string, url: string): void {
  const login = { serverName: name, serverUrl: url, accessToken: TOKEN, expiresAt: Date.now() + 3_600_000 }
  fs.mkdirSync(CLAUDE_HOME, { recursive: true })
  fs.writeFileSync(path.join(CLAUDE_HOME, '.credentials.json'), JSON.stringify({ mcpOAuth: { [`${name}|1`]: login } }))
}
