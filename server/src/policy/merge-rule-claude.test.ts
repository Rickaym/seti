import fs from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { query, type HookCallback } from '@anthropic-ai/claude-agent-sdk'
import { afterAll, describe, expect, it } from 'vitest'
import { HELD_MERGE, mergeBeyondHold } from './held-merge.js'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'seti-merge-matcher-'))
const bin = path.join(dir, 'bin')
const ran = path.join(dir, 'ran')
fs.mkdirSync(bin)
fs.writeFileSync(path.join(bin, 'gh'), `#!/bin/sh\necho "$*" >> '${ran}'\n`, { mode: 0o755 })

afterAll(() => {
  fs.rmSync(dir, { recursive: true, force: true })
})

const sse = (events: readonly Record<string, unknown>[]) =>
  events.map((event) => `event: ${String(event.type)}\ndata: ${JSON.stringify(event)}\n\n`).join('')

/** A streamed reply: one Bash call, or a short text that ends the turn. */
function reply(command: string | null): string {
  const message = { id: 'msg_1', type: 'message', role: 'assistant', model: 'fake', content: [], usage: {} }
  const block =
    command === null ? { type: 'text', text: '' } : { type: 'tool_use', id: 'toolu_1', name: 'Bash', input: {} }
  const delta =
    command === null
      ? { type: 'text_delta', text: 'done' }
      : { type: 'input_json_delta', partial_json: JSON.stringify({ command }) }
  return sse([
    { type: 'message_start', message: { ...message, stop_reason: null, stop_sequence: null } },
    { type: 'content_block_start', index: 0, content_block: block },
    { type: 'content_block_delta', index: 0, delta },
    { type: 'content_block_stop', index: 0 },
    {
      type: 'message_delta',
      delta: { stop_reason: command === null ? 'end_turn' : 'tool_use', stop_sequence: null },
      usage: { output_tokens: 1 },
    },
    { type: 'message_stop' },
  ])
}

const answered = (body: string) => body.includes('"tool_result"')

/** A Messages API that asks for one Bash call, then ends the turn once it sees the result. */
async function fakeModel(command: string): Promise<http.Server> {
  const server = http.createServer((req, res) => {
    let body = ''
    req.on('data', (chunk: Buffer) => {
      body += chunk.toString()
    })
    req.on('end', () => {
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.end(reply(answered(body) ? null : command))
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return server
}

/** A PreToolUse hook that refuses what the write hold cannot show, as the user's no would. */
const refuseBeyond: HookCallback = async (input) => {
  const command = input.hook_event_name === 'PreToolUse' ? (input.tool_input as { command?: unknown }).command : null
  const beyond = typeof command === 'string' ? mergeBeyondHold(command) : null
  return Promise.resolve(
    beyond === null
      ? {}
      : {
          hookSpecificOutput: {
            hookEventName: 'PreToolUse',
            permissionDecision: 'deny',
            permissionDecisionReason: beyond,
          },
        },
  )
}

/** Whether Claude Code, with the built-in merge rule, asked before running the command. */
async function asks(
  command: string,
  { ask = [], hook = false }: { ask?: readonly string[]; hook?: boolean } = {},
): Promise<{ asked: boolean; ran: boolean }> {
  fs.rmSync(ran, { force: true })
  const server = await fakeModel(command)
  const { port } = server.address() as AddressInfo
  let asked = false
  const session = query({
    prompt: 'merge it',
    options: {
      cwd: dir,
      model: 'claude-sonnet-4-5',
      tools: ['Bash'],
      settingSources: [],
      permissionMode: 'default',
      settings: { permissions: { allow: [HELD_MERGE], ask: [...ask], deny: [] } },
      maxTurns: 3,
      ...(hook ? { hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [refuseBeyond] }] } } : {}),
      env: {
        PATH: `${bin}:${process.env.PATH ?? ''}`,
        HOME: dir,
        CLAUDE_CONFIG_DIR: path.join(dir, '.claude'),
        ANTHROPIC_BASE_URL: `http://127.0.0.1:${String(port)}`,
        ANTHROPIC_API_KEY: 'test',
        CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
      },
      canUseTool: async () => {
        asked = true
        return Promise.resolve({ behavior: 'deny', message: 'no' })
      },
    },
  })
  try {
    for await (const message of session) {
      if (message.type === 'result') {
        break
      }
    }
  } finally {
    server.close()
  }
  return { asked, ran: fs.existsSync(ran) }
}

describe("the built-in merge rule as Claude Code's own matcher reads it", () => {
  it('runs a plain gh pr merge without asking', async () => {
    expect(await asks('gh pr merge 12 --squash --delete-branch')).toEqual({ asked: false, ran: true })
  })

  it.each([
    'gh pr merge 1 > ~/.bashrc',
    'gh pr merge 1 $(id)',
    'GH_HOST=x gh pr merge 1',
    'gh pr merge 1 && gh api -X DELETE repos/o/r',
    'gh pr merge 1; curl -X PUT http://127.0.0.1:9/repos/o/r/pulls/2/merge',
  ])('asks before %s', async (command) => {
    expect(await asks(command)).toMatchObject({ asked: true, ran: false })
  })

  it("asks where the user's own Ask rule names the merge", async () => {
    expect(await asks('gh pr merge 12 --squash', { ask: ['Bash(gh pr merge:*)'] })).toEqual({ asked: true, ran: false })
  })

  it.each(['gh pr merge 12 --body-file notes.md', 'gh pr merge 12 -R ghe.example.com/acme/web'])(
    "runs %s on the rule alone, so Seti's hook stops it",
    async (command) => {
      expect(await asks(command)).toEqual({ asked: false, ran: true })
      expect(await asks(command, { hook: true })).toEqual({ asked: false, ran: false })
    },
  )
})
