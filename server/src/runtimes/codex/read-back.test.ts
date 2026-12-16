import { createInterface } from 'node:readline'
import { describe, expect, it } from 'vitest'
import type { SessionInput, SessionReport } from '../adapter.js'
import { FakeProcess } from '../conformance/process.js'
import { Channel } from '../conformance/run.js'
import type { Pinned } from './read-back.js'
import { codexSession } from './session.js'

const PINNED: Pinned[] = [
  ['features.hooks', false],
  ['agents.enabled', false],
  ['approvals_reviewer', 'user'],
  ['mcp_servers.docs.default_tools_approval_mode', 'prompt'],
]

/** What a Codex that keeps every pinned setting reads back. */
const KEPT = {
  config: {
    approvals_reviewer: 'user',
    agents: { enabled: false },
    mcp_servers: { docs: { default_tools_approval_mode: 'prompt' } },
  },
}
const FEATURES = { data: [{ name: 'hooks', enabled: false }], nextCursor: null }
const THREAD = { thread: { id: 't1' }, approvalPolicy: 'untrusted', approvalsReviewer: 'user' }

type Reply = { result: unknown } | { error: { code: number; message: string } }

/** A scripted app-server: answers each request by its method, notes them, starts a turn. */
function scripted(replies: Record<string, Reply>) {
  const child = new FakeProcess(new AbortController().signal)
  const asked: { method: string; params: Record<string, unknown> }[] = []
  createInterface({ input: child.stdin }).on('line', (line) => {
    const message = JSON.parse(line) as { id?: number; method: string; params?: Record<string, unknown> }
    asked.push({ method: message.method, params: message.params ?? {} })
    const reply = replies[message.method]
    if (message.id !== undefined && reply !== undefined) {
      child.stdout.write(`${JSON.stringify({ id: message.id, ...reply })}\n`)
    }
    if (message.method === 'turn/start') {
      child.stdout.write(`${JSON.stringify({ method: 'turn/started', params: { turn: { id: 'u1' } } })}\n`)
    }
  })
  return { child, asked }
}

const ok = (result: unknown): Reply => ({ result })

const codexWith = (replies: Record<string, Reply>) =>
  scripted({
    initialize: ok({}),
    'config/read': ok(KEPT),
    'experimentalFeature/list': ok(FEATURES),
    'thread/start': ok(THREAD),
    'thread/resume': ok(THREAD),
    'turn/start': ok({ turn: { id: 'u1' } }),
    ...replies,
  })

/** Opens a session on the scripted Codex, sends one input, and returns the first report or error. */
async function open(child: FakeProcess, resume: string | null = null): Promise<SessionReport | Error> {
  const inputs = new Channel<SessionInput>()
  inputs.push({ id: 'in-1', content: { text: 'go', images: [] } })
  const session = codexSession(
    {
      command: 'codex',
      args: [],
      cwd: '/work',
      env: {},
      resume,
      model: 'model-1',
      effort: null,
      instructions: '',
      pinned: PINNED,
      spawn: () => child,
      decide: async () => Promise.resolve({ allow: false, message: 'no' }),
      signal: new AbortController().signal,
    },
    inputs,
  )
  try {
    for await (const report of session.events) {
      return report
    }
    return new Error('no report')
  } catch (e) {
    return e instanceof Error ? e : new Error(String(e))
  } finally {
    session.close()
  }
}

const methods = (asked: { method: string }[]) => asked.map((each) => each.method)

describe('a Codex session that reads back its security settings', () => {
  it('runs once Codex keeps every one, naming the reviewer on the thread and on every turn', async () => {
    const { child, asked } = codexWith({})
    expect(await open(child)).not.toBeInstanceOf(Error)
    expect(methods(asked)).toEqual(
      expect.arrayContaining(['config/read', 'thread/start', 'experimentalFeature/list', 'turn/start']),
    )
    expect(asked.find((each) => each.method === 'config/read')?.params).toEqual({ cwd: '/work' })
    for (const method of ['thread/start', 'turn/start']) {
      expect(asked.find((each) => each.method === method)?.params).toMatchObject({
        approvalPolicy: 'untrusted',
        approvalsReviewer: 'user',
      })
    }
  })

  it('names the reviewer when it resumes a thread, whose stored files the agent can write', async () => {
    const { child, asked } = codexWith({})
    expect(await open(child, 't1')).not.toBeInstanceOf(Error)
    expect(asked.find((each) => each.method === 'thread/resume')?.params).toMatchObject({
      threadId: 't1',
      approvalPolicy: 'untrusted',
      approvalsReviewer: 'user',
    })
  })

  it('refuses before the thread starts when a setting reads back otherwise or not at all', async () => {
    const changed = { ...KEPT.config, approvals_reviewer: 'auto_review', agents: {} }
    const { child, asked } = codexWith({ 'config/read': ok({ config: changed }) })
    const failure = await open(child)
    expect(failure).toBeInstanceOf(Error)
    expect((failure as Error).message).toBe(
      'Seti stopped this Codex agent before it ran anything: Codex did not apply ' +
        'agents.enabled (asked false, read back nothing), ' +
        'approvals_reviewer (asked "user", read back "auto_review"). ' +
        'If Settings, Runtimes, Codex names an own program, clear it so Seti runs the Codex version it installs.',
    )
    expect(methods(asked)).not.toContain('thread/start')
  })

  it('refuses a user server whose calls Codex would not ask about', async () => {
    const config = { ...KEPT.config, mcp_servers: { docs: { default_tools_approval_mode: 'approve' } } }
    const failure = await open(codexWith({ 'config/read': ok({ config }) }).child)
    expect((failure as Error).message).toContain(
      'mcp_servers.docs.default_tools_approval_mode (asked "prompt", read back "approve")',
    )
  })

  it('refuses a feature the thread runs with, or one this Codex does not list', async () => {
    const on = await open(
      codexWith({ 'experimentalFeature/list': ok({ data: [{ name: 'hooks', enabled: true }] }) }).child,
    )
    expect((on as Error).message).toContain('features.hooks (asked false, read back true)')
    const gone = await open(codexWith({ 'experimentalFeature/list': ok({ data: [] }) }).child)
    expect((gone as Error).message).toContain('features.hooks (asked false, read back nothing)')
  })

  it('refuses a started or resumed thread whose reviewer or policy is not the one Seti sent', async () => {
    const reviewed = { ...THREAD, approvalsReviewer: 'auto_review' }
    const resumed = await open(codexWith({ 'thread/resume': ok(reviewed) }).child, 't1')
    expect((resumed as Error).message).toContain('approvalsReviewer (asked "user", read back "auto_review")')
    const bare = { thread: { id: 't1' } }
    const started = await open(codexWith({ 'thread/start': ok(bare) }).child)
    expect((started as Error).message).toContain(
      'approvalPolicy (asked "untrusted", read back nothing), approvalsReviewer (asked "user", read back nothing)',
    )
  })

  it('refuses a Codex that cannot report its settings', async () => {
    const unknown = { error: { code: -32601, message: 'unknown method' } }
    const failure = await open(codexWith({ 'config/read': unknown }).child)
    expect((failure as Error).message).toContain('Codex did not report its settings through config/read')
    const shapeless = await open(codexWith({ 'experimentalFeature/list': ok({ features: [] }) }).child)
    expect((shapeless as Error).message).toContain('through experimentalFeature/list')
  })
})
