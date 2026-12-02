import { describe, expect, it, vi } from 'vitest'
import { sql } from '../db.js'
import { auditEvents } from '../store/audit.js'
import { taskInputs } from '../store/inputs.js'
import { threadFollows } from '../store/threads.js'
import { EA_AUTH } from '../test-auth.js'
import { readMailReplies, type GmailSession } from './gmail-reader.js'
import { REPLY_SETTLE_MS, routeDueReplies } from './route.js'
import { api, data, quietTask } from './test-slack-kit.js'
import { agentMessages } from './test-whatsapp-kit.js'

vi.mock(import('../mcp-identity.js'), async (original) => ({
  ...(await original()),
  messagingService: async (server: string) => Promise.resolve(server === 'gmail' ? 'gmail' : null),
}))

let ids = 0
const hex = () => `18c2f0a1${String(++ids).padStart(8, '0')}`
const sent = (id: string, thread: string) => JSON.stringify({ id, threadId: thread, labelIds: ['SENT'] })

/** A message in a get_thread answer, from Dana unless the fields say otherwise. */
const mail = (fields: Record<string, unknown> = {}) => ({
  id: hex(),
  labelIds: ['INBOX'],
  internalDate: String(Date.now() + 60_000),
  payload: { headers: [{ name: 'From', value: 'Dana <dana@example.com>' }] },
  body: 'Thursday works, key sk-ant-api03-secret',
  ...fields,
})

/** A fake Gmail MCP server holding threads by id, counting what Seti asked for. */
function fakeGmail(threads: Record<string, unknown[]>) {
  const asked: string[] = []
  const open = async (): Promise<GmailSession> =>
    Promise.resolve({
      thread: async (id: string) => {
        asked.push(id)
        return Promise.resolve({ id, messages: threads[id] ?? [] })
      },
      close: async () => Promise.resolve(),
    })
  return { open, asked }
}

const turn = async (on: boolean) => data(await api('PUT', '/channels/mail-replies', { on }))

const queuedFor = async (task: string) =>
  sql<{ message: string; bot: boolean; text: string }[]>`SELECT r.message, r.bot, r.text FROM thread_reply r
    JOIN thread_follow f ON f.id = r.follow_id WHERE f.task_id = ${task} ORDER BY r.id`

/** An agent that sent one mail in a new thread; returns the task, the thread and the sent id. */
async function mailer() {
  const [task, thread, message] = [await quietTask(), hex(), hex()]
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
    expect(follow).toMatchObject({ service: 'gmail', channel: thread, thread, since: message })
    const replied = hex()
    await agentMessages(task, 'x', { server: 'gmail', tool: 'reply', result: sent(hex(), replied) })
    await agentMessages(task, 'x', { server: 'gmail', tool: 'trash_thread', result: sent(hex(), hex()) })
    await agentMessages(task, 'x', { server: 'other', tool: 'send_message', result: sent(hex(), hex()) })
    await agentMessages(task, 'x', { server: 'gmail', tool: 'send_message', result: 'Sent.' })
    expect((await threadFollows.forTask(task)).map((f) => f.thread)).toEqual(expect.arrayContaining([thread, replied]))
    expect(await threadFollows.forTask(task)).toHaveLength(2)
  })

  it('reads nothing while Mail replies is off, the state it starts in', async () => {
    await turn(false)
    const { thread } = await mailer()
    const gmail = fakeGmail({ [thread]: [mail()] })
    expect(await readMailReplies(gmail.open)).toBe(0)
    expect(gmail.asked).toEqual([])
  })

  it('queues only new mail someone else wrote, redacted, and marks automatic answers as bots', async () => {
    const { task, thread, message } = await mailer()
    const old = mail({ internalDate: String(Date.now() - 3_600_000) })
    const own = mail({ labelIds: ['SENT'] })
    const agent = mail({ id: message })
    const reply = mail()
    const away = mail({ payload: { headers: [{ name: 'Auto-Submitted', value: 'auto-replied' }] } })
    const gmail = fakeGmail({ [thread]: [old, own, agent, reply, away] })
    await turn(true)
    await readMailReplies(gmail.open)
    expect(gmail.asked).toContain(thread)
    const queued = await queuedFor(task)
    expect(queued.map((r) => [r.message, r.bot])).toEqual([
      [reply.id, false],
      [away.id, true],
    ])
    expect(queued[0]?.text).toContain('Thursday works')
    expect(queued[0]?.text).not.toContain('sk-ant-api03-secret')
    await readMailReplies(gmail.open)
    expect(await queuedFor(task)).toHaveLength(2)
    await turn(false)
  })

  it('hands a reply to the agent as a thread update naming the sender, and keeps no text', async () => {
    const { task, thread } = await mailer()
    const gmail = fakeGmail({ [thread]: [mail()] })
    await turn(true)
    await readMailReplies(gmail.open)
    await turn(false)
    await routeDueReplies(new Date(Date.now() + REPLY_SETTLE_MS + 1000).toISOString())
    const [update] = await taskInputs.pending(task, 10)
    expect(update).toMatchObject({
      source: 'thread',
      title: 'Dana (dana@example.com) replied in a Gmail thread',
      service: 'gmail',
      from: 'dana@example.com',
    })
    expect((await queuedFor(task)).map((r) => r.text)).toEqual([''])
  })

  it('reads no thread of an archived agent and none at all without a sign-in', async () => {
    const { task, thread } = await mailer()
    await sql`UPDATE task SET archived_at = ${new Date().toISOString()} WHERE id = ${task}`
    const gmail = fakeGmail({ [thread]: [mail()] })
    await turn(true)
    await readMailReplies(gmail.open)
    expect(gmail.asked).not.toContain(thread)
    expect(await readMailReplies(async () => Promise.resolve(null))).toBe(0)
    await turn(false)
  })
})

describe('the Mail replies switch', () => {
  it('starts off, is the user alone to turn, and is audited', async () => {
    const before = await data<{ on: boolean; signed_in: boolean }>(await api('GET', '/channels/mail-replies'))
    expect(before.on).toBe(false)
    const refused = await api('PUT', '/channels/mail-replies', { on: true }, EA_AUTH)
    expect(refused.status).toBe(403)
    expect(await turn(true)).toMatchObject({ on: true })
    const [changed] = (await auditEvents.page({ kind: 'system.mail_replies_changed', limit: 5 })).events
    expect(changed).toMatchObject({ actor: 'user', detail: { on: true } })
    await turn(false)
  })
})
