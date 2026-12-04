import { describe, expect, it, vi } from 'vitest'
import { sql } from '../db.js'
import { taskInputs } from '../store/inputs.js'
import { threadFollows } from '../store/threads.js'
import { THREAD_CAP } from './follow.js'
import { REPLY_SETTLE_MS, routeDueReplies } from './route.js'
import { api, data, quietTask } from './test-slack-kit.js'
import { agentMessages, bridgeMessage, bridgeWebhook, post } from './test-whatsapp-kit.js'

vi.mock(import('../mcp-identity.js'), async (original) => ({
  ...(await original()),
  messagingService: async (server: string) => Promise.resolve(server === 'whatsapp' ? 'whatsapp' : null),
}))

const HOUR = 3_600_000
let numbers = 0
/** A WhatsApp number no other test's agent wrote to. */
const freshNumber = () => `4915100${String(++numbers).padStart(5, '0')}`
const person = (number: string) => `${number}@s.whatsapp.net`
/** A send's fields as the WhatsApp server takes them to quote a person's message in a group. */
const answering = (number: string) => ({
  quoted_message_id: '3A0000000000000000AB',
  quoted_sender_jid: person(number),
  quoted_content: 'a question',
})
const freshGroup = () => `1203630${String(++numbers).padStart(11, '0')}@g.us`

const listed = async (id: string) =>
  (await data<{ id: string; threads?: unknown }[]>(await api('GET', '/channels'))).find((c) => c.id === id)

/** Ends the open window of the agent's follows, as 30 quiet minutes would. */
const closeWindow = async (task: string) =>
  sql`UPDATE thread_follow SET open_until = ${new Date(Date.now() - 60_000).toISOString()} WHERE task_id = ${task}`

const settle = async () => routeDueReplies(new Date(Date.now() + REPLY_SETTLE_MS + 1000).toISOString())

const queued = async (task: string) =>
  (
    await sql<{ message: string }[]>`SELECT r.message FROM thread_reply r JOIN thread_follow f ON f.id = r.follow_id
      WHERE f.task_id = ${task} ORDER BY r.id`
  ).length

/** A filter that keeps group messages only, so a direct chat never reaches the subscribers. */
const GROUPS_ONLY = 'export default function filter(e) { return e.payload.isGroup === true }'

/** A bridge webhook with its switches as given, after one bridge message marked it WhatsApp. */
async function bridge(name: string, switches: { replies?: boolean; dms?: boolean }) {
  const hook = await bridgeWebhook(name)
  await post(hook, bridgeMessage(person(freshNumber())))
  await data(await api('PUT', `/channels/${hook.channel.id}/threads`, switches))
  return hook
}

describe('following WhatsApp chats agents write in', () => {
  it('follows the chat of a send that worked, by its chat id, and keeps no message', async () => {
    const task = await quietTask()
    const number = freshNumber()
    await agentMessages(task, number)
    const [follow] = await threadFollows.forTask(task)
    expect(follow).toMatchObject({ service: 'whatsapp', channel: person(number), thread: person(number), url: null })
    const sends = await sql`SELECT 1 FROM thread_send WHERE service = 'whatsapp' AND container = ${person(number)}`
    expect(sends).toHaveLength(0)
  })

  it('follows nothing for a failed send, a reaction or a server that is not the WhatsApp bridge', async () => {
    const task = await quietTask()
    await agentMessages(task, freshNumber(), { result: '{"success": false, "message": "Not connected"}' })
    await agentMessages(task, freshNumber(), { tool: 'send_reaction' })
    await agentMessages(task, freshNumber(), { server: 'lookalike' })
    await agentMessages(task, 'not a chat')
    expect(await threadFollows.forTask(task)).toEqual([])
  })

  it('renews the chat with each send and stops the least recently active over the cap', async () => {
    const task = await quietTask()
    const first = freshNumber()
    await agentMessages(task, first)
    await sql`UPDATE thread_follow SET last_sent_at = ${new Date(Date.now() - HOUR).toISOString()}
      WHERE task_id = ${task}`
    await agentMessages(task, first)
    const [renewed] = await threadFollows.forTask(task)
    expect(Date.parse(renewed?.last_sent_at ?? '')).toBeGreaterThan(Date.now() - 60_000)
    for (let n = 0; n < THREAD_CAP; n += 1) {
      await agentMessages(task, freshNumber())
    }
    const follows = await threadFollows.forTask(task)
    expect(follows.filter((f) => f.stopped_at === null)).toHaveLength(THREAD_CAP)
    expect(follows.find((f) => f.channel === person(first))?.stop_reason).toBe('cap')
  })

  it('marks a generic webhook WhatsApp on its first bridge message, with both switches off', async () => {
    const hook = await bridgeWebhook('Bridge marks')
    expect(hook.channel.threads).toBeNull()
    await post(hook, { title: 'Not the bridge' })
    expect((await listed(hook.channel.id))?.threads).toBeNull()
    await post(hook, bridgeMessage(person(freshNumber())))
    expect((await listed(hook.channel.id))?.threads).toEqual({
      service: 'whatsapp',
      replies: false,
      dms: false,
      message_seen_at: null,
    })
  })

  it('queues nothing while the switches are off', async () => {
    const hook = await bridge('Bridge off', { replies: false, dms: false })
    const [task, number] = [await quietTask(), freshNumber()]
    await agentMessages(task, number)
    await post(hook, bridgeMessage(person(number)))
    expect(await queued(task)).toBe(0)
  })

  it('leaves a direct reply to the filter alone while Chats is off, and hands it over once on', async () => {
    const hook = await bridge('Bridge filtered', { replies: false, dms: false })
    await data(await api('PUT', `/channels/${hook.channel.id}/filter`, { script: GROUPS_ONLY, enabled: true }))
    const [task, number] = [await quietTask(), freshNumber()]
    await agentMessages(task, number)
    expect((await post(hook, bridgeMessage(person(number)))).status).toBe('filtered')
    expect(await queued(task)).toBe(0)
    await data(await api('PUT', `/channels/${hook.channel.id}/threads`, { dms: true }))
    expect((await post(hook, bridgeMessage(person(number)))).status).toBe('filtered')
    expect(await queued(task)).toBe(1)
  })
})

describe('WhatsApp replies with Chats and Groups on', () => {
  it('hands the agent the next message in a direct chat as a thread update, without its text kept', async () => {
    const hook = await bridge('Bridge chats', { dms: true })
    const [task, number] = [await quietTask(), freshNumber()]
    await agentMessages(task, number)
    const answer = await post(hook, bridgeMessage(person(number), { content: 'Thursday works, token sk-ant-api03-x' }))
    expect(answer.reason).not.toContain('mentions only')
    await settle()
    const [update] = await taskInputs.pending(task, 10)
    expect(update).toMatchObject({
      source: 'thread',
      title: `Dana replied in WhatsApp +${number}`,
      service: 'whatsapp',
      channel: person(number),
      from: '491709999999',
      url: null,
    })
    expect(update?.body).toContain('Thursday works')
    expect(update?.body).not.toContain('sk-ant-api03-x')
    const texts = await sql<{ text: string }[]>`SELECT r.text FROM thread_reply r JOIN thread_follow f
      ON f.id = r.follow_id WHERE f.task_id = ${task}`
    expect(texts.map((row) => row.text)).toEqual([''])
  })

  it('never queues the user own messages, reactions, messages without an id or chats past the window', async () => {
    const hook = await bridge('Bridge skips', { dms: true })
    const [task, number, late] = [await quietTask(), freshNumber(), freshNumber()]
    await agentMessages(task, number)
    await post(hook, bridgeMessage(person(number), { isFromMe: true }))
    await post(hook, bridgeMessage(person(number), { eventType: 'reaction', content: 'ok' }))
    await post(hook, bridgeMessage(person(number), { messageId: '' }))
    await agentMessages(task, late)
    await sql`UPDATE thread_follow SET last_sent_at = ${new Date(Date.now() - 25 * HOUR).toISOString()}
      WHERE task_id = ${task} AND container = ${person(late)}`
    await post(hook, bridgeMessage(person(late)))
    expect(await queued(task)).toBe(0)
  })

  it('after the window, takes only group replies that quote the user account, and only with Groups on', async () => {
    const chatsOnly = await bridge('Bridge chats only', { dms: true })
    const groups = await bridge('Bridge groups', { replies: true, dms: false })
    const [task, group] = [await quietTask(), freshGroup()]
    await agentMessages(task, group)
    await closeWindow(task)
    await post(chatsOnly, bridgeMessage(group, { quotedIsFromMe: true }))
    expect(await queued(task)).toBe(0)
    await post(groups, bridgeMessage(group))
    await post(groups, bridgeMessage(group, { quotedIsFromMe: false }))
    expect(await queued(task)).toBe(0)
    await post(groups, bridgeMessage(group, { quotedIsFromMe: true }))
    expect(await queued(task)).toBe(1)
  })

  it('takes an unquoted group message from the person the send answered, and no one else', async () => {
    const hook = await bridge('Bridge answered', { replies: true, dms: false })
    const [task, group, asker, other] = [await quietTask(), freshGroup(), freshNumber(), freshNumber()]
    await agentMessages(task, group, { input: answering(asker) })
    await closeWindow(task)
    await post(hook, bridgeMessage(group, { sender: other }))
    await post(hook, bridgeMessage(group, { sender: asker, quotedMessageId: '3EB0FFFF', quotedIsFromMe: false }))
    expect(await queued(task)).toBe(0)
    await post(hook, bridgeMessage(group, { sender: asker, content: 'Thanks' }))
    expect(await queued(task)).toBe(1)
    await settle()
    const [update] = await taskInputs.pending(task, 10)
    expect(update).toMatchObject({ source: 'thread', title: 'Dana replied in a WhatsApp group', from: asker })
  })

  it('takes an unquoted group message from someone the send mentioned, within the window only', async () => {
    const hook = await bridge('Bridge mentioned', { replies: true, dms: false })
    const [task, group, named, asker] = [await quietTask(), freshGroup(), freshNumber(), freshNumber()]
    await agentMessages(task, group, { input: { mentions: [person(named)] } })
    await agentMessages(task, group, { input: answering(asker) })
    await closeWindow(task)
    await post(hook, bridgeMessage(group, { sender: named }))
    expect(await queued(task)).toBe(1)
    await sql`UPDATE thread_follow SET last_sent_at = ${new Date(Date.now() - 25 * HOUR).toISOString()}
      WHERE task_id = ${task}`
    await closeWindow(task)
    await post(hook, bridgeMessage(group, { sender: asker }))
    expect(await queued(task)).toBe(1)
  })

  it('hands the agent every group message in the 30 minutes after it wrote, whoever writes', async () => {
    const hook = await bridge('Bridge open window', { replies: true, dms: false })
    const [task, group, other] = [await quietTask(), freshGroup(), freshNumber()]
    await agentMessages(task, group)
    await post(hook, bridgeMessage(group, { sender: other }))
    await post(hook, bridgeMessage(group, { sender: other, quotedMessageId: '3EB0EEEE', quotedIsFromMe: false }))
    await post(hook, bridgeMessage(group, { sender: other, isFromMe: true }))
    expect(await queued(task)).toBe(2)
    const [follow] = await threadFollows.forTask(task)
    const ends = await sql<{ open_until: string }[]>`SELECT open_until FROM thread_follow WHERE id = ${follow?.id ?? 0}`
    const left = Date.parse(ends[0]?.open_until ?? '') - Date.now()
    expect(left).toBeGreaterThan(29 * 60_000)
    expect(left).toBeLessThanOrEqual(30 * 60_000)
  })

  it('takes the answered person quoting an unknown message hours later, then opens the window again', async () => {
    const hook = await bridge('Bridge late answer', { replies: true, dms: false })
    const [task, group, asker, other] = [await quietTask(), freshGroup(), freshNumber(), freshNumber()]
    await agentMessages(task, group, { input: answering(asker) })
    await sql`UPDATE thread_follow SET last_sent_at = ${new Date(Date.now() - 4 * HOUR).toISOString()}
      WHERE task_id = ${task}`
    await closeWindow(task)
    await post(hook, bridgeMessage(group, { sender: other }))
    expect(await queued(task)).toBe(0)
    await post(hook, bridgeMessage(group, { sender: asker, quotedMessageId: '3A0000000000000000CD' }))
    expect(await queued(task)).toBe(1)
    await post(hook, bridgeMessage(group, { sender: other }))
    expect(await queued(task)).toBe(2)
    await closeWindow(task)
    await post(hook, bridgeMessage(group, { sender: other }))
    expect(await queued(task)).toBe(2)
  })
})
