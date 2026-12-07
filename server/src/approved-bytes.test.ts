import type { CanUseTool, PermissionResult } from '@anthropic-ai/claude-agent-sdk'
import type { AnswerPermissionInput, PermissionRequest, Task } from '@seti/shared'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { createApp } from './app.js'
import { tasks } from './db.js'
import type * as Identity from './mcp-identity.js'
import { endSession, runTurn } from './runner.js'
import { USER_AUTH } from './test-auth.js'
import { waitIdle } from './wait-idle.js'

/** Each turn's text is a JSON tool call the agent asks for; its reply is what the SDK got back. */
const sdk = await vi.hoisted(async () => {
  const { FakeSdk, fakeAssistant, fakeResult } = await import('./fake-sdk.js')
  const ask = async (canUseTool: CanUseTool, text: string, signal: AbortSignal): Promise<PermissionResult | null> => {
    const { tool, input } = JSON.parse(text) as { tool: string; input: Record<string, unknown> }
    return canUseTool(tool, input, { signal, toolUseID: 'toolu_send', requestId: 'req_send' })
  }
  const fake = new FakeSdk(async function* (turn) {
    const { canUseTool } = turn.session.options
    const result = canUseTool === undefined ? null : await ask(canUseTool, turn.text, turn.signal)
    yield fakeAssistant(JSON.stringify(result))
    yield fakeResult()
  })
  return { fake, query: fake.query }
})

vi.mock('@anthropic-ai/claude-agent-sdk', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  query: sdk.query,
}))

const SERVICES: Readonly<Record<string, Identity.MessagingService>> = {
  'slack-user': 'slack-client',
  whatsapp: 'whatsapp',
  gmail: 'gmail',
}

vi.mock('./mcp-identity.js', async (importOriginal) => ({
  ...(await importOriginal<typeof Identity>()),
  messagingService: async (server: string) => Promise.resolve(SERVICES[server] ?? null),
}))

const app = createApp()
const headers = { host: 'localhost', ...USER_AUTH, 'content-type': 'application/json' }
const created: string[] = []

async function newTask(): Promise<Task> {
  const id = `approved-bytes-${String(created.length + 1)}`
  await tasks.insert({ id, title: id, repo_id: null, cwd: '/tmp', worktree: false, pr_urls: [] })
  created.push(id)
  const task = await tasks.get(id)
  if (task === undefined) {
    throw new Error('no task')
  }
  return task
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await app.request(`/api${path}`, {
    method,
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  const json = (await res.json()) as { data: T; error?: { detail: string } }
  if (res.status !== 200) {
    throw new Error(`${String(res.status)} ${json.error?.detail ?? ''}`)
  }
  return json.data
}

async function pending(taskId: string): Promise<PermissionRequest> {
  return vi.waitFor(
    async () => {
      const all = await call<PermissionRequest[]>('GET', `/tasks/${taskId}/permission-requests`)
      const request = all.find((r) => r.state === 'pending')
      if (request === undefined) {
        throw new Error('No request waits yet')
      }
      return request
    },
    { interval: 10 },
  )
}

async function lastReply(taskId: string): Promise<{ behavior: string; updatedInput: Record<string, unknown> }> {
  const page = await call<{
    messages: { kind: string; payload: { type?: string; message?: { content: { text?: string }[] } } }[]
  }>('GET', `/tasks/${taskId}/messages`)
  const replies = page.messages.filter((row) => row.kind === 'sdk' && row.payload.type === 'assistant')
  return JSON.parse(replies.at(-1)?.payload.message?.content[0]?.text ?? 'null') as {
    behavior: string
    updatedInput: Record<string, unknown>
  }
}

/** Asks for the call, answers its request from the card, and returns the input the tool got. */
async function sent(tool: string, input: Record<string, unknown>, answer: Partial<AnswerPermissionInput>) {
  const task = await newTask()
  await runTurn(task.id, JSON.stringify({ tool, input }))
  const request = await pending(task.id)
  await call('POST', `/tasks/${task.id}/permission-requests/${request.id}`, { decision: 'allow', ...answer })
  await waitIdle(task.id)
  const reply = await lastReply(task.id)
  expect(reply.behavior).toBe('allow')
  return { request, ran: reply.updatedInput }
}

afterAll(async () => {
  for (const id of created) {
    await endSession(id)
  }
})

const B = String.fromCodePoint(0x2022)
const WIDE = String.fromCodePoint(0xe9, 0x74, 0xe9, 0x20, 0x1f680)

/** Line breaks of each kind, spaces and tabs at the ends, a literal backslash-n, wide characters. */
const AWKWARD = `Line one  \nLine two\r\n\n${B} bullet\n\tindented \\n stays literal\n${WIDE}  `

const SENDS = [
  {
    name: 'Slack',
    tool: 'mcp__slack-user__conversations_add_message',
    input: { channel_id: 'C0123456789', text: 'Draft', content_type: 'text/plain' },
    field: 'text',
  },
  {
    name: 'WhatsApp',
    tool: 'mcp__whatsapp__send_message',
    input: { recipient: '905551112233', message: 'Draft' },
    field: 'message',
  },
  {
    name: 'Gmail',
    tool: 'mcp__gmail__send_message',
    input: { to: ['ada@example.com'], subject: 'Hello', body: 'Draft' },
    field: 'body',
  },
] as const

describe('the text the user approved is the text the tool gets', () => {
  for (const send of SENDS) {
    it(`passes a ${send.name} message edited in place to the tool byte for byte`, async () => {
      const { request, ran } = await sent(send.tool, send.input, { text: AWKWARD, careful: true })
      expect(request.plain?.edit?.field).toBe(send.field)
      expect(ran[send.field]).toBe(AWKWARD)
      expect(ran).toEqual({ ...send.input, [send.field]: AWKWARD })
    })

    it(`passes a ${send.name} message the user did not edit to the tool byte for byte`, async () => {
      const input = { ...send.input, [send.field]: AWKWARD }
      const { ran } = await sent(send.tool, input, {})
      expect(ran).toEqual(input)
    })
  }
})

describe('Keep line breaks on a Slack Markdown send', () => {
  const tool = 'mcp__slack-user__conversations_add_message'
  const text = `Status\n${B} first\n${B} second`

  it('sends it as plain text and changes nothing else, the text byte for byte', async () => {
    const input = { channel_id: 'C0123456789', text, content_type: 'text/markdown' }
    const { request, ran } = await sent(tool, input, { keep_breaks: true })
    expect(request.plain?.message).toBe(`Status${B} first${B} second`)
    expect(request.plain?.breaks).toMatchObject({ args: { content_type: 'text/plain' }, message: text })
    expect(ran).toEqual({ ...input, content_type: 'text/plain' })
    const [answered] = await call<PermissionRequest[]>('GET', `/tasks/${request.task_id}/permission-requests`)
    expect(answered?.edited).toEqual(['content_type'])
  })

  it('sets the content type the call left to the server default, with an edited text', async () => {
    const input = { channel_id: 'C0123456789', text }
    const { ran } = await sent(tool, input, { keep_breaks: true, text: `${text}\n${B} third`, careful: true })
    expect(ran).toEqual({ ...input, text: `${text}\n${B} third`, content_type: 'text/plain' })
  })

  it('refuses it on a send whose line breaks Slack keeps already', async () => {
    const task = await newTask()
    const input = { channel_id: 'C0123456789', text: 'one\n\ntwo', content_type: 'text/markdown' }
    await runTurn(task.id, JSON.stringify({ tool, input }))
    const request = await pending(task.id)
    await expect(
      call('POST', `/tasks/${task.id}/permission-requests/${request.id}`, { decision: 'allow', keep_breaks: true }),
    ).rejects.toThrow(/keeps its line breaks already/)
  })
})
