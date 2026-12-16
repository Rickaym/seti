import { createInterface } from 'node:readline'
import { describe, expect, it } from 'vitest'
import { acpSession } from './acp/session.js'
import type { RuntimeSession, RuntimeShapes, SessionInput } from './adapter.js'
import { sessionGoneIn } from './claude/resume.js'
import { codexAdapter } from './codex/adapter.js'
import { codexSession } from './codex/session.js'
import { FakeProcess } from './conformance/process.js'
import { Channel } from './conformance/run.js'
import { GEMINI_CONFIG_FILES, geminiLaunch } from './gemini/launch.js'
import { scriptedAdapter } from './scripted/adapter.js'

type Reply = { result: unknown } | { error: Record<string, unknown> }

/** A runtime on a fake process that answers each request by its method, as the table says. */
function answering(replies: Record<string, Reply>): FakeProcess {
  const child = new FakeProcess(new AbortController().signal)
  createInterface({ input: child.stdin }).on('line', (line) => {
    const message = JSON.parse(line) as { id?: number; method?: string }
    const reply = message.method === undefined ? undefined : replies[message.method]
    if (message.id !== undefined && reply !== undefined) {
      child.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: message.id, ...reply })}\n`)
    }
  })
  return child
}

/** The error the session's reports end with before any report. */
async function failureOf<S extends RuntimeShapes>(session: RuntimeSession<S>): Promise<unknown> {
  try {
    for await (const report of session.events) {
      return report
    }
  } catch (e) {
    return e
  } finally {
    session.close()
  }
  return null
}

const common = { args: [], cwd: '/work', env: {}, model: 'model-1', signal: new AbortController().signal }
const noInputs = () => new Channel<SessionInput>()

describe("each runtime's word that its session is gone", () => {
  it("is Claude Code's refusal of the session it was asked to resume, in its result or its exit", () => {
    const result = {
      type: 'result',
      subtype: 'error_during_execution',
      is_error: true,
      num_turns: 0,
      errors: ['No conversation found with session ID: 0b9c58a2-4f4e-4c55-9a35-0e4f2b6f1d11'],
    }
    const exit = new Error(
      'Claude Code process exited with code 1\nNo conversation found with session ID: 0b9c58a2-4f4e-4c55-9a35-0e4f2b6f1d11',
    )
    expect(sessionGoneIn(result, '0b9c58a2-4f4e-4c55-9a35-0e4f2b6f1d11')).toBe(true)
    expect(sessionGoneIn(exit, '0b9c58a2-4f4e-4c55-9a35-0e4f2b6f1d11')).toBe(true)
    expect(sessionGoneIn(result, 'another-session')).toBe(false)
    expect(sessionGoneIn({ ...result, errors: ['API Error: 500'] }, '0b9c58a2-4f4e-4c55-9a35-0e4f2b6f1d11')).toBe(false)
  })

  it("is Codex's answer that it has no rollout of the thread it was asked to resume", async () => {
    const child = answering({
      initialize: { result: {} },
      'config/read': { result: { config: {} } },
      'thread/resume': { error: { code: -32600, message: 'no rollout found for thread id 019a-thread' } },
    })
    const session = codexSession(
      {
        ...common,
        command: 'codex',
        resume: '019a-thread',
        effort: null,
        instructions: '',
        pinned: [],
        spawn: () => child,
        decide: async () => Promise.resolve({ allow: false, message: 'no' }),
      },
      noInputs(),
    )
    const failure = await failureOf(session)
    expect(codexAdapter.sessionGone(failure, '019a-thread')).toBe(true)
    expect(codexAdapter.sessionGone(failure, '019b-thread')).toBe(false)
  })

  it("is Gemini CLI's refusal to load an unknown session, read from the error's details", async () => {
    const details =
      'Invalid session identifier "c1d2-chat".\n  Searched for sessions in /home/agent/.gemini/tmp/work/chats.'
    const child = answering({
      initialize: { result: { protocolVersion: 1 } },
      'session/load': { error: { code: -32603, message: 'Internal error', data: { details } } },
    })
    const launch = geminiLaunch({ node: 'node', entry: 'gemini.js', config: '/run/seti-gemini' })
    const session = acpSession(
      {
        ...common,
        label: 'Gemini CLI',
        command: 'node',
        resume: 'c1d2-chat',
        servers: {},
        spawn: () => child,
        decide: async () => Promise.resolve({ allow: false, message: 'no' }),
      },
      noInputs(),
    )
    const failure = await failureOf(session)
    expect(launch.sessionGone(failure, 'c1d2-chat')).toBe(true)
    expect(launch.sessionGone(failure, 'e3f4-chat')).toBe(false)
  })

  it("is the scripted runtime's exit for a session it never saved", () => {
    const exit = new Error('The scripted runtime exited with 1: no saved session scripted-9')
    expect(scriptedAdapter.sessionGone(exit, 'scripted-9')).toBe(true)
    expect(scriptedAdapter.sessionGone(new Error('The scripted runtime exited with 1: crashed'), 'scripted-9')).toBe(
      false,
    )
  })
})

describe("Seti's settings for Gemini CLI", () => {
  it('turn its clean-up of old sessions off, so an idle agent keeps its conversation', () => {
    const settings = JSON.parse(GEMINI_CONFIG_FILES['settings.json'] ?? '{}') as {
      general: { sessionRetention: { enabled: boolean } }
    }
    expect(settings.general.sessionRetention).toEqual({ enabled: false })
  })
})
