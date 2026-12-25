import fs from 'node:fs'
import type { SDKMessage, SessionMessage } from '@anthropic-ai/claude-agent-sdk'
import type { Question } from '@seti/shared'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { createApp } from './app.js'
import { messages, tasks } from './db.js'
import { saveTranscript } from './fake-sdk.js'
import { settleAll } from './question-delivery.js'
import { toolsFor } from './seti-tools/levels.js'
import { callSetiTool } from './seti-tools/server.js'
import { questions } from './store/questions.js'
import { userApi } from './test-api.js'
import { waitIdle } from './wait-idle.js'

const scratch = await vi.hoisted(async () => {
  const { mkdtempSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const nodePath = await import('node:path')
  const root = mkdtempSync(nodePath.join(tmpdir(), 'seti-ask-rewind-'))
  process.env.SETI_HOME = nodePath.join(root, 'seti')
  process.env.SETI_CLAUDE_HOME = nodePath.join(root, 'claude')
  return root
})

const sdk = await vi.hoisted(async () => {
  const { FakeSdk, fakeResult } = await import('./fake-sdk.js')
  const state = { chain: [] as unknown[] }
  const fake = new FakeSdk(function* () {
    yield fakeResult()
  })
  const getSessionMessages = async () => Promise.resolve(state.chain)
  return { state, fake, getSessionMessages }
})

vi.mock('@anthropic-ai/claude-agent-sdk', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  query: sdk.fake.query,
  getSessionMessages: sdk.getSessionMessages,
}))

const SESSION = 'session-ask'
const TASK = 'ask-rewind-task'
const app = createApp()
const { send } = userApi(app)

const asSdk = (value: object) => value as unknown as SDKMessage
const reply = (uuid: string, text: string) =>
  asSdk({
    type: 'assistant',
    message: { content: [{ type: 'text', text }] },
    parent_tool_use_id: null,
    uuid,
    session_id: SESSION,
  })
const done = () =>
  asSdk({
    type: 'result',
    subtype: 'success',
    is_error: false,
    result: 'ok',
    total_cost_usd: 0,
    duration_ms: 1,
    num_turns: 1,
    session_id: SESSION,
    uuid: crypto.randomUUID(),
  })
const entry = (type: 'user' | 'assistant', uuid: string, content: unknown): SessionMessage => ({
  type,
  uuid,
  session_id: SESSION,
  message: { role: type, content },
  parent_tool_use_id: null,
  parent_agent_id: null,
})

const prompt = async (payload: Record<string, unknown>) =>
  (await messages.insert(TASK, { kind: 'prompt', payload: { text: '', ...payload } }, [])).id
const said = async (uuid: string, text: string) => {
  await messages.insert(TASK, { kind: 'sdk', payload: reply(uuid, text) }, [])
  await messages.insert(TASK, { kind: 'sdk', payload: done() }, [])
}

const updatesFor = async (groupId: string) =>
  (await messages.page(TASK, 100)).messages.filter(
    (row) => row.kind === 'input' && row.payload.source === 'seti' && row.payload.request_id === groupId,
  )

afterAll(() => {
  fs.rmSync(scratch, { recursive: true, force: true })
})

describe('a rewind past the turn that read the answers to an earlier question', () => {
  it('sends those answers to the agent again, as a fresh update', async () => {
    await tasks.insert({ id: TASK, title: 'Ask rewind', repo_id: null, cwd: scratch, worktree: false, pr_urls: [] })
    await tasks.setSession(TASK, { sessionId: SESSION, permissionMode: 'bypassPermissions', model: 'claude' })
    saveTranscript(scratch, SESSION)
    const tool = toolsFor('off').find((each) => each.name === 'ask_question')
    if (tool === undefined) {
      throw new Error('ask_question is missing')
    }
    await prompt({ text: 'first' })
    const input = {
      questions: [{ question: 'Ship it?', header: 'Ship', options: [{ label: 'Yes' }, { label: 'No' }] }],
    }
    await callSetiTool(tool, TASK, input, { callId: 'toolu_ask_first' })
    await said('a1', 'asked')
    const second = await prompt({ text: 'second' })
    await said('a2', 'two')
    const [question] = await questions.openList(TASK)
    if (question === undefined) {
      throw new Error('no open question')
    }
    const item = { action: 'answer' as const, id: question.id, selected: ['Yes'], other: null }
    await settleAll([{ question: question satisfies Question, item }], 'user')
    await prompt({ auto: true, inputs: 1 })
    await said('a3', 'shipping')
    expect(await updatesFor(question.group_id)).toHaveLength(1)

    sdk.state.chain = [entry('user', 'u1', 'first'), entry('assistant', 'a1', 'asked'), entry('user', 'u2', 'second')]
    const before = sdk.fake.prompts.length
    expect((await send('POST', `/tasks/${TASK}/rewind`, { message_id: second })).status).toBe(200)
    await waitIdle(TASK)
    const updates = await updatesFor(question.group_id)
    expect(updates).toHaveLength(2)
    expect((updates[1]?.id ?? 0) > second).toBe(true)
    expect(sdk.fake.prompts.slice(before).filter((text) => text.includes(`ask="${question.group_id}"`))).toHaveLength(1)
    expect((await questions.byIds([question.id]))[0]?.status).toBe('answered')
  })
})
