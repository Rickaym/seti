import type { HookCallbackMatcher, HookEvent, Options } from '@anthropic-ai/claude-agent-sdk'
import type { AuditEvent, PermissionRequest, Question, Task } from '@seti/shared'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { asAgent } from './access.js'
import { createApp } from './app.js'
import { tasks } from './db.js'
import { answerElicitation } from './elicitation.js'
import { answerQuestions } from './question-answers.js'
import { listAcks } from './request-acks.js'
import { endSession, runTurn } from './runner.js'
import { auditEvents } from './store/audit.js'
import { timeoutSettings } from './store/permissions.js'
import { EA_AUTH, USER_AUTH } from './test-auth.js'

/**
 * Runs an MCP call of the mail server as Claude Code does, through Seti's hooks and canUseTool,
 * and has the server ask its question mid-call. Claude Code 2.1 keeps no accept from an SDK
 * `Elicitation` hook, so only the SDK's `onElicitation` answers; with none it declines.
 */
const sdk = await vi.hoisted(async () => {
  const { FakeSdk, fakeAssistant, fakeResult } = await import('./fake-sdk.js')
  const TOOL = 'mcp__mail__send_message'
  const fire = async (options: Options, event: HookEvent, input: Record<string, unknown>, signal: AbortSignal) => {
    const name = typeof input.tool_name === 'string' ? input.tool_name : ''
    const matchers: HookCallbackMatcher[] = options.hooks?.[event] ?? []
    const hooks = matchers
      .filter((m) => m.matcher === undefined || new RegExp(`^(?:${m.matcher})$`).test(name))
      .flatMap((m) => m.hooks)
    const base = { session_id: 'fake', transcript_path: '', cwd: '/tmp', hook_event_name: event }
    const outputs = await Promise.all(
      hooks.map(async (hook) => hook({ ...base, ...input } as never, undefined, { signal })),
    )
    return (
      outputs
        .map((output) => ('hookSpecificOutput' in output ? output.hookSpecificOutput : undefined))
        .find((own) => own !== undefined) ?? null
    )
  }
  const schemas: Record<string, unknown> = {
    confirm: { type: 'object', properties: {} },
    form: {
      type: 'object',
      properties: {
        label: { type: 'string', title: 'Label for the mail' },
        folder: { type: 'string', title: 'Folder', enum: ['Inbox', 'Archive'] },
        copies: { type: 'integer', title: 'Copies' },
      },
    },
    secret: { type: 'object', properties: { password: { type: 'string', title: 'Account password' } } },
    gmail: {
      type: 'object',
      properties: {
        approval_choice: {
          type: 'string',
          title: 'Allow claude-code to use send_message for this recipient?',
          enum: ['ALLOW_ONCE', 'ALLOW_AUDIENCE_ALWAYS', 'ALLOW_TOOL_ALWAYS', 'DENY_ONCE'],
          enumNames: ['Allow once', 'Always allow for this recipient', 'Always allow this tool', "Don't allow"],
        },
      },
      required: ['approval_choice'],
    },
  }
  const fake = new FakeSdk(async function* (turn) {
    const { options } = turn.session
    const [kind = 'confirm', allow = 'rule'] = turn.text.split(' ')
    const id = `toolu_${kind}_${allow}`
    const input = { to: 'ana@example.com', subject: 'Hi' }
    await fire(options, 'PreToolUse', { tool_name: TOOL, tool_input: input, tool_use_id: id }, turn.signal)
    if (allow === 'ask') {
      await options.canUseTool?.(TOOL, input, { signal: turn.signal, toolUseID: id, requestId: 'req' })
    }
    const asked = { serverName: 'mail', message: 'Send this email to ana@example.com?', mode: 'form' as const }
    const answering = { signal: turn.signal, requestId: 'elicit' }
    const elicit = (await options.onElicitation?.(
      { ...asked, requestedSchema: schemas[kind] as never },
      answering,
    )) ?? {
      action: 'decline',
    }
    const post = await fire(options, 'PostToolUseFailure', { tool_name: TOOL, tool_use_id: id }, turn.signal)
    yield fakeAssistant(JSON.stringify({ elicit, post }))
    yield fakeResult()
  })
  return { fake, query: fake.query }
})

vi.mock('@anthropic-ai/claude-agent-sdk', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  query: sdk.query,
}))

const app = createApp()
const headers = { host: 'localhost', ...USER_AUTH, 'content-type': 'application/json' }
const created: string[] = []

async function newTask(): Promise<Task> {
  const id = `elicit-task-${String(created.length + 1)}`
  await tasks.insert({ id, title: id, repo_id: null, cwd: '/tmp', worktree: false, pr_urls: [] })
  created.push(id)
  const task = await tasks.get(id)
  if (task === undefined) {
    throw new Error('no task')
  }
  return task
}

async function request(method: string, path: string, body?: unknown, auth: object = USER_AUTH) {
  const res = await app.request(`/api${path}`, {
    method,
    headers: { ...headers, ...auth },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  return { status: res.status, json: (await res.json()) as { data: unknown; error?: { detail: string } } }
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const { status, json } = await request(method, path, body)
  if (status !== 200) {
    throw new Error(`${String(status)} ${json.error?.detail ?? ''}`)
  }
  return json.data as T
}

const waitFor = async <T>(read: () => Promise<T | undefined>): Promise<T> =>
  vi.waitFor(
    async () => {
      const found = await read()
      expect(found).toBeDefined()
      return found as T
    },
    { interval: 10, timeout: 5000 },
  )

const openQuestions = async (taskId: string, count = 1) =>
  waitFor(async () => {
    const open = await call<Question[]>('GET', `/questions?task_id=${taskId}`)
    return open.length === count ? open : undefined
  })

interface Reply {
  elicit: { action?: string; content?: Record<string, unknown> }
  post: { additionalContext?: string } | null
}

async function reply(taskId: string): Promise<Reply> {
  return waitFor(async () => {
    const page = await call<{
      messages: { kind: string; payload: { type?: string; message?: { content: { text?: string }[] } } }[]
    }>('GET', `/tasks/${taskId}/messages`)
    const last = page.messages.filter((row) => row.kind === 'sdk' && row.payload.type === 'assistant').at(-1)
    const text = last?.payload.message?.content[0]?.text
    return text === undefined ? undefined : (JSON.parse(text) as Reply)
  })
}

const audited = async (taskId: string, kind: string) =>
  (await auditEvents.page({ limit: 50, kind })).events.filter((event: AuditEvent) => event.subject_id === taskId)

afterAll(async () => {
  for (const id of created) {
    await endSession(id)
  }
})

describe("an MCP server's question during a call", () => {
  it('is accepted once on the strength of the user allowing that very call, and audited without its text', async () => {
    const task = await newTask()
    await runTurn(task.id, 'confirm ask')
    const pending = await waitFor(async () => {
      const [first] = await call<PermissionRequest[]>('GET', `/tasks/${task.id}/permission-requests`)
      return first
    })
    await call('POST', `/tasks/${task.id}/permission-requests/${pending.id}`, { decision: 'allow' })
    const { elicit, post } = await reply(task.id)
    expect(elicit).toEqual({ action: 'accept', content: {} })
    expect(post).toBeNull()
    expect(await call<Question[]>('GET', `/questions?task_id=${task.id}`)).toEqual([])
    const [event] = await audited(task.id, 'mcp.confirmation_answered')
    expect(event?.detail).toEqual({
      server: 'mail',
      tool: 'mcp__mail__send_message',
      call_id: 'toolu_confirm_ask',
      basis: 'user_allow',
    })
    expect(JSON.stringify(event)).not.toContain('ana@example.com')
  })

  it("answers Gmail's approval choice with Allow once on the user's Allow, and asks Yes or No otherwise", async () => {
    const allowed = await newTask()
    await runTurn(allowed.id, 'gmail ask')
    const pending = await waitFor(async () => {
      const [first] = await call<PermissionRequest[]>('GET', `/tasks/${allowed.id}/permission-requests`)
      return first
    })
    await call('POST', `/tasks/${allowed.id}/permission-requests/${pending.id}`, { decision: 'allow' })
    expect((await reply(allowed.id)).elicit).toEqual({ action: 'accept', content: { approval_choice: 'ALLOW_ONCE' } })
    expect(await call<Question[]>('GET', `/questions?task_id=${allowed.id}`)).toEqual([])
    const ruled = await newTask()
    await runTurn(ruled.id, 'gmail rule')
    const [question] = await openQuestions(ruled.id)
    expect(question?.kind).toBe('yes_no')
    await call('POST', '/questions/answers', { items: [{ action: 'answer', id: question?.id, selected: ['Yes'] }] })
    expect((await reply(ruled.id)).elicit).toEqual({ action: 'accept', content: { approval_choice: 'ALLOW_ONCE' } })
  })

  it('asks the user when an Allow rule ran the call, and passes their Yes on', async () => {
    const task = await newTask()
    await runTurn(task.id, 'confirm rule')
    const [question] = await openQuestions(task.id)
    expect(question).toMatchObject({ server: 'mail', kind: 'yes_no', prompt: 'Send this email to ana@example.com?' })
    const refused = await request(
      'POST',
      '/questions/answers',
      {
        items: [{ action: 'answer', id: question?.id, selected: ['Yes'] }],
      },
      EA_AUTH,
    )
    expect(refused.status).toBe(403)
    await call('POST', '/questions/answers', { items: [{ action: 'answer', id: question?.id, selected: ['Yes'] }] })
    expect((await reply(task.id)).elicit).toMatchObject({ action: 'accept', content: {} })
  })

  it('tells the agent in one sentence that the user declined', async () => {
    const task = await newTask()
    await runTurn(task.id, 'confirm rule')
    const [question] = await openQuestions(task.id)
    await call('POST', '/questions/answers', { items: [{ action: 'dismiss', id: question?.id }] })
    const { elicit, post } = await reply(task.id)
    expect(elicit).toMatchObject({ action: 'decline' })
    expect(post?.additionalContext).toBe('The mail MCP server asked the user to confirm, and the user declined.')
  })

  it('shows the fields a server asks for as questions and returns typed values', async () => {
    const task = await newTask()
    await runTurn(task.id, 'form rule')
    const open = await openQuestions(task.id, 3)
    expect(open.map((q) => [q.kind, q.options.map((o) => o.label)])).toEqual([
      ['choice', []],
      ['choice', ['Inbox', 'Archive']],
      ['choice', []],
    ])
    const [label, folder, copies] = open
    await call('POST', '/questions/answers', {
      items: [
        { action: 'answer', id: label?.id, other: 'Invoices' },
        { action: 'answer', id: folder?.id, selected: ['Archive'] },
        { action: 'answer', id: copies?.id, other: '2' },
      ],
    })
    expect((await reply(task.id)).elicit).toMatchObject({
      action: 'accept',
      content: { label: 'Invoices', folder: 'Archive', copies: 2 },
    })
  })

  it('refuses a question that asks for a secret without showing it to the user', async () => {
    const task = await newTask()
    await runTurn(task.id, 'secret rule')
    const { elicit, post } = await reply(task.id)
    expect(elicit).toMatchObject({ action: 'decline' })
    expect(post?.additionalContext).toContain('asked for a secret')
    expect(await call<Question[]>('GET', `/questions?task_id=${task.id}`)).toEqual([])
    expect(await audited(task.id, 'mcp.question_refused')).toHaveLength(1)
  })

  it('refuses agents, and cancels with a sentence when nobody answers before the call stops waiting', async () => {
    const task = await newTask()
    const stop = new AbortController()
    const ask = { server: 'mail', message: 'Send it?', schema: { type: 'object', properties: {} } }
    const answer = answerElicitation(task.id, ask, stop.signal)
    const [question] = await openQuestions(task.id)
    await expect(
      asAgent(task, async () =>
        answerQuestions({ items: [{ action: 'answer', id: question?.id ?? '', selected: ['Yes'], other: null }] }),
      ),
    ).rejects.toThrow("Agents cannot answer the user's questions")
    stop.abort()
    expect(await answer).toEqual({
      action: 'cancel',
      note: 'The mail MCP server asked the user a question that was not answered in time.',
    })
    expect(await call<Question[]>('GET', `/questions?task_id=${task.id}`)).toEqual([])
    expect((await listAcks(task.id)).acks).toEqual([])
  })

  it('cancels a question nobody answers within the request timeout and leaves a row to acknowledge', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['setTimeout', 'clearTimeout'] })
    try {
      await timeoutSettings.set(15)
      const task = await newTask()
      const ask = { server: 'mail', message: 'Send it?', schema: { type: 'object', properties: {} } }
      const answer = answerElicitation(task.id, ask, new AbortController().signal)
      await openQuestions(task.id)
      await vi.advanceTimersByTimeAsync(15 * 60_000)
      expect((await answer).action).toBe('cancel')
      expect((await listAcks(task.id)).acks).toMatchObject([
        { reason: 'timed_out', outcome: 'expired', what: 'A question of the mail MCP server' },
      ])
    } finally {
      vi.useRealTimers()
      await timeoutSettings.set(60)
    }
  })
})
