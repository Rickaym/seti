import { describe, expect, it, vi } from 'vitest'
import { sql } from '../db.js'
import { auditEvents } from '../store/audit.js'
import { taskInputs } from '../store/inputs.js'
import { threadFollows } from '../store/threads.js'
import { EA_AUTH } from '../test-auth.js'
import { GmailReadError } from './gmail-mcp.js'
import { readMailReplies, type GmailSession } from './gmail-reader.js'
import { listFollows } from './keep.js'
import { REPLY_SETTLE_MS, routeDueReplies } from './route.js'
import { gmailId, gmailMessage, gmailThread, NO_CONFIRMATION_TEXT, ownMessage } from './test-gmail-kit.js'
import { api, data, quietTask } from './test-slack-kit.js'
import { agentMessages } from './test-whatsapp-kit.js'

vi.mock(import('../mcp-identity.js'), async (original) => ({
  ...(await original()),
  messagingService: async (server: string) => Promise.resolve(server === 'gmail' ? 'gmail' : null),
}))

/** A send_message result as Google's server words it: the message id, its thread and a link. */
const sent = (id: string, thread: string) =>
  JSON.stringify({ id, threadId: thread, viewUrl: `https://mail.google.com/mail/u/0/#all/${thread}` })

/** A fake Gmail MCP server holding threads by id, counting what Seti asked for. */
function fakeGmail(threads: Record<string, unknown[]>) {
  const asked: string[] = []
  const open = async (): Promise<GmailSession> =>
    Promise.resolve({
      thread: async (id: string) => {
        asked.push(id)
        return Promise.resolve(gmailThread(id, threads[id] ?? []))
      },
    })
  return { open, asked }
}

const failing = (reason: string) => async (): Promise<GmailSession> =>
  Promise.resolve({ thread: async () => Promise.reject(new GmailReadError(reason)) })

const turn = async (on: boolean) => data(await api('PUT', '/channels/mail-replies', { on }))

const queuedFor = async (task: string) =>
  sql<{ message: string; bot: boolean; text: string }[]>`SELECT r.message, r.bot, r.text FROM thread_reply r
    JOIN thread_follow f ON f.id = r.follow_id WHERE f.task_id = ${task} ORDER BY r.id`

/** An agent that sent one mail in a new thread; returns the task, the thread and the sent id. */
async function mailer() {
  const [task, thread, message] = [await quietTask(), gmailId(), gmailId()]
  await agentMessages(task, 'dana@example.com', {
    server: 'gmail',
    tool: 'send_message',
    result: sent(message, thread),
  })
  return { task, thread, message }
}

describe('following Gmail threads agents send in', () => {
  it('follows the thread a send, reply or forward reports, keeping the sent id', async () => {
    const { task, thread, message } = await mailer()
    const [follow] = await threadFollows.forTask(task)
    expect(follow).toMatchObject({ service: 'gmail', channel: thread, thread, since: message, read_error: null })
    const replied = gmailId()
    await agentMessages(task, 'x', { server: 'gmail', tool: 'reply', result: sent(gmailId(), replied) })
    await agentMessages(task, 'x', { server: 'gmail', tool: 'trash_thread', result: sent(gmailId(), gmailId()) })
    await agentMessages(task, 'x', { server: 'other', tool: 'send_message', result: sent(gmailId(), gmailId()) })
    await agentMessages(task, 'x', { server: 'gmail', tool: 'send_message', result: 'Sent.' })
    expect((await threadFollows.forTask(task)).map((f) => f.thread)).toEqual(expect.arrayContaining([thread, replied]))
    expect(await threadFollows.forTask(task)).toHaveLength(2)
  })

  it('reads nothing while Mail replies is off, the state it starts in', async () => {
    await turn(false)
    const { thread } = await mailer()
    const gmail = fakeGmail({ [thread]: [gmailMessage()] })
    expect(await readMailReplies(gmail.open)).toBe(0)
    expect(gmail.asked).toEqual([])
  })

  it('queues only new mail someone else wrote, its own words redacted, and marks bounces as bots', async () => {
    const { task, thread, message } = await mailer()
    const old = gmailMessage({ internalDate: String(Date.now() - 3_600_000) })
    const own = ownMessage()
    const agent = gmailMessage({ id: message })
    const reply = gmailMessage({ plaintextBody: 'Thursday works, key sk-ant-api03-secret\n\nOn Thu, x wrote:\n> hi' })
    const bounce = gmailMessage({ sender: 'mailer-daemon@googlemail.com', addressDisplayNames: [] })
    const gmail = fakeGmail({ [thread]: [old, own, agent, reply, bounce] })
    await turn(true)
    await readMailReplies(gmail.open)
    expect(gmail.asked).toContain(thread)
    const queued = await queuedFor(task)
    expect(queued.map((r) => [r.message, r.bot])).toEqual([
      [reply.id, false],
      [bounce.id, true],
    ])
    expect(queued[0]?.text).toContain('Thursday works')
    expect(queued[0]?.text).not.toContain('sk-ant-api03-secret')
    expect(queued[0]?.text).not.toContain('wrote:')
    await readMailReplies(gmail.open)
    expect(await queuedFor(task)).toHaveLength(2)
    await turn(false)
  })

  it('hands a reply to the agent as a thread update naming the sender, and keeps no text', async () => {
    const { task, thread } = await mailer()
    const gmail = fakeGmail({ [thread]: [ownMessage(), gmailMessage()] })
    await turn(true)
    await readMailReplies(gmail.open)
    await turn(false)
    await routeDueReplies(new Date(Date.now() + REPLY_SETTLE_MS + 1000).toISOString())
    const [update] = await taskInputs.pending(task, 10)
    expect(update).toMatchObject({
      source: 'thread',
      kind: 'reply',
      title: 'Dana Smith (dana@example.com) replied in the Gmail thread "Planning"',
      body: 'Thursday works.',
      service: 'gmail',
      from: 'dana@example.com',
    })
    expect((await queuedFor(task)).map((r) => r.text)).toEqual([''])
  })

  it('reads no thread of an archived agent', async () => {
    const { task, thread } = await mailer()
    await sql`UPDATE task SET archived_at = ${new Date().toISOString()} WHERE id = ${task}`
    const gmail = fakeGmail({ [thread]: [gmailMessage()] })
    await turn(true)
    await readMailReplies(gmail.open)
    expect(gmail.asked).not.toContain(thread)
    await turn(false)
  })
})

describe('when Seti cannot read a followed Gmail thread', () => {
  const unreadable = async (task: string) =>
    (await taskInputs.pending(task, 10, true)).filter(
      (input) => input.source === 'thread' && input.kind === 'unreadable',
    )

  it('says why on the follow, on the switch and once to the agent, until a read works', async () => {
    const { task, thread } = await mailer()
    await turn(true)
    const reason = `Google's Gmail server could not get_thread: ${NO_CONFIRMATION_TEXT}`
    await readMailReplies(failing(reason))
    await readMailReplies(failing(reason))
    const [follow] = await listFollows(task)
    expect(follow?.read_error).toBe(reason)
    expect(await data(await api('GET', '/channels/mail-replies'))).toMatchObject({ error: reason, stale: false })
    const told = await unreadable(task)
    expect(told).toHaveLength(1)
    expect(told[0]).toMatchObject({ delivery: 'with_message', thread })
    expect(told[0]?.body).toContain(reason)
    await readMailReplies(fakeGmail({ [thread]: [] }).open)
    expect((await listFollows(task))[0]?.read_error).toBeNull()
    const after = await data<{ error: string | null; read_at: string | null }>(
      await api('GET', '/channels/mail-replies'),
    )
    expect(after.error).toBeNull()
    expect(after.read_at).not.toBeNull()
    await turn(false)
  })

  it('names a missing sign-in, and a reader that has not run for 15 minutes is stale', async () => {
    const { task } = await mailer()
    await turn(true)
    await readMailReplies(async () => Promise.resolve(null))
    expect((await listFollows(task))[0]?.read_error).toBe('The host has no Gmail sign-in Seti can read with')
    await sql`UPDATE thread_reader SET ran_at = ${new Date(Date.now() - 16 * 60_000).toISOString()}`
    expect(await data(await api('GET', '/channels/mail-replies'))).toMatchObject({ on: true, stale: true })
    await readMailReplies(fakeGmail({}).open)
    expect(await data(await api('GET', '/channels/mail-replies'))).toMatchObject({ stale: false })
    await turn(false)
  })
})

describe('the Mail replies switch', () => {
  it('starts off, is the user alone to turn, and is audited', async () => {
    await sql`DELETE FROM thread_reader`
    const before = await data<{ on: boolean; signed_in: boolean }>(await api('GET', '/channels/mail-replies'))
    expect(before).toMatchObject({ on: false, stale: false, error: null })
    const refused = await api('PUT', '/channels/mail-replies', { on: true }, EA_AUTH)
    expect(refused.status).toBe(403)
    expect(await turn(true)).toMatchObject({ on: true, stale: false })
    const [changed] = (await auditEvents.page({ kind: 'system.mail_replies_changed', limit: 5 })).events
    expect(changed).toMatchObject({ actor: 'user', detail: { on: true } })
    await turn(false)
  })
})
