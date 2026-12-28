import { randomUUID } from 'node:crypto'
import type { MailThreading, RuntimeEvent } from '@seti/shared'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { tasks } from '../db.js'
import type { McpLogin, McpTokens } from '../mcp-oauth.js'
import { callHash } from '../permission-grants.js'
import { auditEvents } from '../store/audit.js'
import { gmailSentIn } from '../threads/gmail-send.js'
import { answerMailDeliver, answerNativeMail } from './delivery.js'
import { forgetIdentities } from './identity.js'
import { callNativeGmail } from './native.js'
import { noteGmailReads } from './reads.js'
import {
  ANSWERED_HEADERS,
  FAKE_TOKEN,
  MESSAGE_ID,
  SENT_ID,
  THREAD_ID,
  fakeGoogle,
  fullMessage,
  googleError,
  type Seen,
} from './test-google.js'
import { noteMailTicket } from './tickets.js'

const LOGIN: McpLogin = {
  key: 'gmail|test',
  name: 'gmail',
  url: new URL('https://gmailmcp.googleapis.com/mcp/v1'),
  accessToken: FAKE_TOKEN,
  refreshToken: undefined,
  expiresAt: undefined,
  clientId: undefined,
  clientSecret: undefined,
  authorizationServer: undefined,
  metadataUrl: undefined,
}

const state = vi.hoisted((): { threading: MailThreading['state']; login: string } => ({
  threading: 'ready',
  login: 'gmail|test',
}))

vi.mock('./readiness.js', () => ({
  ensureMailThreading: async (): Promise<MailThreading> =>
    Promise.resolve({
      state: state.threading,
      detail:
        state.threading === 'ready'
          ? {
              checked_at: new Date().toISOString(),
              reason: null,
              scopes: ['mail.google.com'],
              send: true,
              read: true,
              settings: true,
              profile: '2xx',
            }
          : null,
    }),
}))

vi.mock('../mcp-identity.js', () => ({
  provedService: async (server: string) => Promise.resolve(server === 'gmail' ? 'gmail' : null),
}))

vi.mock('../sandbox-mcp.js', async (original) => ({
  ...(await original<object>()),
  mcpTokens: {
    logins: () => [{ ...LOGIN, key: state.login }],
    tokenFor: async () => Promise.resolve(FAKE_TOKEN),
    state: () => 'ok',
    expiredFor: () => null,
    secretServers: () => new Set(),
  } satisfies McpTokens,
}))

const TOOL = 'mcp__gmail__reply'
const REPLY = { messageId: MESSAGE_ID, body: 'Thanks, see you then.' }
const SEND_PATH = '/upload/gmail/v1/users/me/messages/send'
const MESSAGE = fullMessage({
  mimeType: 'text/plain',
  headers: { ...ANSWERED_HEADERS, 'Content-Type': 'text/plain; charset=UTF-8' },
  content: 'Shall we meet on Monday?',
})

type Answer = Response | Error

function google(send?: () => Answer, search?: () => Answer) {
  return fakeGoogle((url) => {
    if (url.pathname === SEND_PATH) {
      return send?.() ?? Response.json({ id: SENT_ID, threadId: THREAD_ID, labelIds: ['SENT'] })
    }
    if (url.pathname.endsWith('/settings/sendAs')) {
      return Response.json({ sendAs: [{ sendAsEmail: 'owner@example.com', displayName: 'Owner', isDefault: true }] })
    }
    if (url.pathname.endsWith('/users/me/messages')) {
      return search?.() ?? Response.json({ resultSizeEstimate: 0 })
    }
    return Response.json(MESSAGE)
  })
}

const sends = (seen: Seen[]) => seen.filter((one) => one.url.includes(SEND_PATH))

async function newTask(): Promise<string> {
  const id = `mail-${randomUUID()}`
  await tasks.insert({ id, title: id, repo_id: null, cwd: '/tmp', worktree: false, pr_urls: [] })
  return id
}

/** The agent read the answered message this turn, through the Gmail server. */
function readMessage(taskId: string, tool = 'get_message'): void {
  const call = { callId: 'read-1', kind: 'mcp', name: `mcp__gmail__${tool}`, input: {} }
  const message = { id: MESSAGE_ID, threadId: THREAD_ID, subject: 'Quarterly plan', from: 'ada@example.org' }
  noteGmailReads(taskId, [
    { type: 'tool.started', call: { ...call, mcp: { server: 'gmail', tool } } } as RuntimeEvent,
    { type: 'tool.ended', callId: 'read-1', status: 'ok', result: { text: JSON.stringify(message), images: 0 } },
  ] as RuntimeEvent[])
}

const ask = (args: Record<string, unknown> = REPLY) => ({ tool: 'reply' as const, hash: callHash('reply', args) })

const latest = async (taskId: string) =>
  (await auditEvents.page({ limit: 20 })).events.filter((one) => one.subject_id === taskId)

beforeEach(() => {
  state.threading = 'ready'
  state.login = LOGIN.key
  forgetIdentities()
})

/** A task that read the answered message and had this reply allowed. */
async function allowed(input: Record<string, unknown> = REPLY): Promise<string> {
  const taskId = await newTask()
  readMessage(taskId)
  noteMailTicket(taskId, TOOL, input)
  return taskId
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('delivering an allowed Gmail reply', () => {
  it('uses the approved plan once across native retries and returns the original thread', async () => {
    const fake = google()
    vi.stubGlobal('fetch', fake.fetcher)
    const taskId = await allowed()
    const first = await callNativeGmail('reply', REPLY, 'gmail', taskId)
    expect(first).toMatchObject({ structuredContent: { id: SENT_ID, threadId: THREAD_ID } })
    expect(await callNativeGmail('reply', REPLY, 'gmail', taskId)).toEqual(first)
    expect(sends(fake.seen)).toHaveLength(1)
  })

  it('a native ticket is bound to the approved account, server and exact reply', async () => {
    const fake = google()
    vi.stubGlobal('fetch', fake.fetcher)
    const taskId = await allowed()
    const account = { server: 'gmail', key: LOGIN.key }
    const changed = await answerNativeMail(taskId, ask({ ...REPLY, body: 'New words' }), account)
    expect(changed).toMatchObject({ kind: 'answer', result: { isError: true } })
    const other = await answerNativeMail(taskId, ask(), { ...account, server: 'other' })
    expect(other).toMatchObject({ kind: 'answer', result: { isError: true } })
    const switched = await answerNativeMail(taskId, ask(), { ...account, key: 'other|2' })
    expect(switched).toMatchObject({ kind: 'answer', result: { isError: true } })
    expect(sends(fake.seen)).toHaveLength(0)
  })

  it('fails closed on a native approval for a message that was never opened', async () => {
    const taskId = await newTask()
    noteMailTicket(taskId, TOOL, REPLY)
    const answer = await answerNativeMail(taskId, ask(), { server: 'gmail', key: LOGIN.key })
    expect(answer).toMatchObject({ kind: 'answer', result: { isError: true } })
    expect(JSON.stringify(answer)).toContain('not_read')
  })

  it('sends the planned reply once and answers as the connector, also to a repeat', async () => {
    const fake = google()
    vi.stubGlobal('fetch', fake.fetcher)
    const taskId = await newTask()
    readMessage(taskId)
    noteMailTicket(taskId, TOOL, REPLY)
    const first = await answerMailDeliver(taskId, ask())
    const again = await answerMailDeliver(taskId, ask({ body: REPLY.body, messageId: MESSAGE_ID }))
    expect(first).toEqual({
      kind: 'answer',
      result: {
        content: [{ type: 'text', text: JSON.stringify({ id: SENT_ID, threadId: THREAD_ID }) }],
        structuredContent: { id: SENT_ID, threadId: THREAD_ID },
      },
    })
    expect(again).toEqual(first)
    expect(sends(fake.seen)).toHaveLength(1)
    const text = JSON.stringify({ id: SENT_ID, threadId: THREAD_ID })
    expect(gmailSentIn('reply', REPLY, text)).toMatchObject({ thread: THREAD_ID, message: SENT_ID })
    const [sent] = await latest(taskId)
    expect(sent).toMatchObject({ kind: 'task.mail_sent', detail: { message_id: SENT_ID, recipients: 1 } })
    expect(JSON.stringify(sent)).not.toMatch(/example\.(org|com)|Quarterly|Thanks/)
  })

  it('blocks a changed or unapproved call', async () => {
    const fake = google()
    vi.stubGlobal('fetch', fake.fetcher)
    const taskId = await newTask()
    readMessage(taskId)
    noteMailTicket(taskId, TOOL, REPLY)
    expect(await answerMailDeliver(taskId, ask({ ...REPLY, body: 'Edited by the agent' }))).toMatchObject({
      kind: 'answer',
      result: { isError: true },
    })
    expect(await answerMailDeliver(await newTask(), ask())).toMatchObject({ kind: 'answer', result: { isError: true } })
    expect(sends(fake.seen)).toHaveLength(0)
    expect((await latest(taskId))[0]).toMatchObject({ kind: 'task.mail_send_failed', detail: { reason: 'no_ticket' } })
  })

  it('blocks the reply, reading nothing, when threading is not ready or unread', async () => {
    const fake = google()
    vi.stubGlobal('fetch', fake.fetcher)
    state.threading = 'not_checked'
    const notReady = await newTask()
    readMessage(notReady)
    noteMailTicket(notReady, TOOL, REPLY)
    expect(await answerMailDeliver(notReady, ask())).toMatchObject({ kind: 'answer', result: { isError: true } })
    expect((await latest(notReady))[0]).toMatchObject({ detail: { reason: 'not_ready' } })
    state.threading = 'ready'
    const unread = await newTask()
    noteMailTicket(unread, TOOL, REPLY)
    expect(await answerMailDeliver(unread, ask())).toMatchObject({ kind: 'answer', result: { isError: true } })
    expect((await latest(unread))[0]).toMatchObject({ detail: { reason: 'not_read' } })
    expect(fake.seen).toHaveLength(0)
  })

  it('requires a fresh read and approval after the draft review turn ends', async () => {
    const fake = google()
    vi.stubGlobal('fetch', fake.fetcher)
    const taskId = await newTask()
    readMessage(taskId)
    noteGmailReads(taskId, [{ type: 'turn.ended' } as RuntimeEvent])
    noteMailTicket(taskId, TOOL, REPLY)
    const denied = await answerMailDeliver(taskId, ask())
    expect(JSON.stringify(denied)).toContain('get_message')
    readMessage(taskId)
    expect(await answerMailDeliver(taskId, ask())).toMatchObject({ result: { isError: true } })
    expect(fake.seen).toHaveLength(0)
    noteMailTicket(taskId, TOOL, REPLY)
    expect(await answerMailDeliver(taskId, ask())).toMatchObject({ result: { structuredContent: { id: SENT_ID } } })
    expect(sends(fake.seen)).toHaveLength(1)
  })

  it('delivers to recipients the call names when each was on the answered message or is the user', async () => {
    const fake = google()
    vi.stubGlobal('fetch', fake.fetcher)
    const taskId = await newTask()
    readMessage(taskId)
    const send = {
      to: ['ADA@example.org'],
      cc: ['Bo@Example.net', 'owner@example.com'],
      replyToMessageId: MESSAGE_ID,
      body: 'Thanks',
    }
    noteMailTicket(taskId, 'mcp__gmail__send_message', send)
    const answer = await answerMailDeliver(taskId, { tool: 'send_message', hash: callHash('send_message', send) })
    expect(answer).toMatchObject({ kind: 'answer', result: { structuredContent: { id: SENT_ID } } })
    expect(sends(fake.seen)).toHaveLength(1)
  })

  it('blocks a reply to a new address or a search snippet', async () => {
    const fake = google()
    vi.stubGlobal('fetch', fake.fetcher)
    const widened = { ...REPLY, to: ['ada@example.org'], cc: ['new@example.net'] }
    const named = await allowed(widened)
    expect(await answerMailDeliver(named, ask(widened))).toMatchObject({ kind: 'answer', result: { isError: true } })
    expect((await latest(named))[0]).toMatchObject({ detail: { reason: 'new_recipient' } })
    const searched = await newTask()
    readMessage(searched, 'search_threads')
    noteMailTicket(searched, TOOL, REPLY)
    expect(await answerMailDeliver(searched, ask())).toMatchObject({ kind: 'answer', result: { isError: true } })
    expect((await latest(searched))[0]).toMatchObject({ detail: { reason: 'not_read' } })
    expect(sends(fake.seen)).toHaveLength(0)
  })

  it('keeps one outcome for an identical reply allowed again after it went, and plans it once', async () => {
    const fake = google()
    vi.stubGlobal('fetch', fake.fetcher)
    const taskId = await allowed()
    noteMailTicket(taskId, TOOL, REPLY)
    const first = await answerMailDeliver(taskId, ask())
    noteMailTicket(taskId, TOOL, { body: REPLY.body, messageId: MESSAGE_ID })
    expect(await answerMailDeliver(taskId, ask())).toEqual(first)
    expect(sends(fake.seen)).toHaveLength(1)
    expect(fake.seen.filter((one) => one.url.includes(`/messages/${MESSAGE_ID}`))).toHaveLength(1)
  })

  it('refuses to send when the Gmail sign-in changed between the allow and the send', async () => {
    const fake = fakeGoogle((url) => {
      if (url.pathname.endsWith('/settings/sendAs')) {
        state.login = 'gmail|other'
        return Response.json({ sendAs: [{ sendAsEmail: 'owner@example.com', isDefault: true }] })
      }
      return url.pathname === SEND_PATH ? Response.json({ id: SENT_ID, threadId: THREAD_ID }) : Response.json(MESSAGE)
    })
    vi.stubGlobal('fetch', fake.fetcher)
    const taskId = await allowed()
    const answer = await answerMailDeliver(taskId, ask())
    expect(JSON.stringify(answer)).toMatch(/sign-in changed.*Nothing was sent/)
    expect(sends(fake.seen)).toHaveLength(0)
    expect((await latest(taskId))[0]).toMatchObject({ detail: { reason: 'sign_in_changed' } })
  })

  it('records blocked replies once per agent and reason in a window', async () => {
    const taskId = await newTask()
    for (const body of ['one', 'two', 'three']) {
      expect(await answerMailDeliver(taskId, ask({ ...REPLY, body }))).toMatchObject({
        kind: 'answer',
        result: { isError: true },
      })
    }
    expect((await latest(taskId)).filter((one) => one.kind === 'task.mail_send_failed')).toHaveLength(1)
  })

  it('sends at most 60 replies an hour for one agent, leaving other agents their own', async () => {
    const fake = google()
    vi.stubGlobal('fetch', fake.fetcher)
    const taskId = await newTask()
    readMessage(taskId)
    const answers = []
    for (let at = 0; at < 61; at++) {
      const input = { ...REPLY, body: `Reply ${String(at)}` }
      noteMailTicket(taskId, TOOL, input)
      answers.push(await answerMailDeliver(taskId, ask(input)))
    }
    expect(sends(fake.seen)).toHaveLength(60)
    expect(JSON.stringify(answers.at(-1))).toMatch(/at most 60 threaded replies an hour/)
    expect(await answerMailDeliver(await allowed(), ask())).toMatchObject({ result: { structuredContent: {} } })
    expect(sends(fake.seen)).toHaveLength(61)
  })

  it('blocks a reply the plan refuses, such as one with Bcc, before anything is sent', async () => {
    const fake = google()
    vi.stubGlobal('fetch', fake.fetcher)
    const taskId = await newTask()
    readMessage(taskId)
    const withBcc = { ...REPLY, bcc: ['cy@example.net'] }
    noteMailTicket(taskId, TOOL, withBcc)
    expect(await answerMailDeliver(taskId, ask(withBcc))).toMatchObject({ kind: 'answer', result: { isError: true } })
    expect(sends(fake.seen)).toHaveLength(0)
    expect((await latest(taskId))[0]).toMatchObject({ detail: { reason: 'bcc_unconfirmed' } })
  })

  it("answers Google's refusal as a tool error and never falls back to the connector", async () => {
    const fake = google(() => googleError(403, 'insufficientPermissions'))
    vi.stubGlobal('fetch', fake.fetcher)
    const taskId = await newTask()
    readMessage(taskId)
    noteMailTicket(taskId, TOOL, REPLY)
    const answer = await answerMailDeliver(taskId, ask())
    expect(answer).toMatchObject({ kind: 'answer', result: { isError: true } })
    expect(JSON.stringify(answer)).toMatch(/Nothing was sent/)
    expect((await latest(taskId))[0]).toMatchObject({
      kind: 'task.mail_send_failed',
      detail: { reason: 'scope_missing', outcome: 'not_sent' },
    })
  })

  it('looks an unknown outcome up once and never sends again', async () => {
    const fake = google(() => new Response('busy', { status: 503 }))
    vi.stubGlobal('fetch', fake.fetcher)
    const taskId = await newTask()
    readMessage(taskId)
    noteMailTicket(taskId, TOOL, REPLY)
    const answer = await answerMailDeliver(taskId, ask())
    expect(JSON.stringify(answer)).toMatch(/may have been sent/)
    expect(await answerMailDeliver(taskId, ask())).toEqual(answer)
    expect(sends(fake.seen)).toHaveLength(1)
    expect((await latest(taskId))[0]).toMatchObject({
      kind: 'task.mail_send_failed',
      detail: { reason: 'server_error', outcome: 'unknown', check: 'not_seen' },
    })
  })

  it('answers as sent when the lookup after an unknown outcome finds the reply', async () => {
    const found = () => Response.json({ messages: [{ id: SENT_ID, threadId: THREAD_ID }] })
    const fake = google(() => new Response('busy', { status: 502 }), found)
    vi.stubGlobal('fetch', fake.fetcher)
    const taskId = await newTask()
    readMessage(taskId)
    noteMailTicket(taskId, TOOL, REPLY)
    expect(await answerMailDeliver(taskId, ask())).toMatchObject({
      kind: 'answer',
      result: { structuredContent: { id: SENT_ID, threadId: THREAD_ID } },
    })
    expect((await latest(taskId))[0]).toMatchObject({ kind: 'task.mail_sent', detail: { checked: true } })
  })
})
