import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { ListedThread, WatchedChat } from '@seti/shared'
import { describe, expect, it, vi } from 'vitest'
import { sql } from '../db.js'
import { REPLY_SETTLE_MS, routeDueReplies, THREAD_RATE } from './route.js'
import { api, data, quietTask } from './test-slack-kit.js'
import { agentMessages, bridgeMessage, bridgeWebhook, post } from './test-whatsapp-kit.js'
import { writeWatchFile } from './whatsapp-watch.js'

vi.mock(import('../mcp-identity.js'), async (original) => ({
  ...(await original()),
  messagingService: async (server: string) => Promise.resolve(server === 'whatsapp' ? 'whatsapp' : null),
}))

let numbers = 0
const freshGroup = () => `1203631${String(++numbers).padStart(11, '0')}@g.us`
const freshPerson = () => `4915200${String(++numbers).padStart(5, '0')}@s.whatsapp.net`
const other = '491709999998'

const settle = async () => routeDueReplies(new Date(Date.now() + REPLY_SETTLE_MS + 1000).toISOString())
const listed = async (task: string) => data<ListedThread[]>(await api('GET', `/tasks/${task}/threads`))
const queued = async (task: string) =>
  (await sql`SELECT 1 FROM thread_reply r JOIN thread_follow f ON f.id = r.follow_id WHERE f.task_id = ${task}`).length
const closeWindow = async (task: string) =>
  sql`UPDATE thread_follow SET open_until = ${new Date(Date.now() - 60_000).toISOString()} WHERE task_id = ${task}`
const lifetime = async (task: string, follow: number, to: string) =>
  data<ListedThread>(await api('PUT', `/tasks/${task}/threads/${String(follow)}/lifetime`, { lifetime: to }))

async function bridge(name: string, switches: { replies?: boolean; dms?: boolean }) {
  const hook = await bridgeWebhook(name)
  await post(hook, bridgeMessage(freshPerson()))
  await data(await api('PUT', `/channels/${hook.channel.id}/threads`, switches))
  return hook
}

const readWatch = (file: string) => JSON.parse(fs.readFileSync(file, 'utf8')) as { chats: WatchedChat[] }

describe('groups an agent watches', () => {
  it('lists no watch file while no WhatsApp webhook has Groups or Chats on', async () => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'seti-watch-')), 'watched.json')
    fs.writeFileSync(file, '{"chats":[]}\n')
    await writeWatchFile(file)
    expect(fs.existsSync(file)).toBe(false)
  })

  it('gives a group follow the agent started replies only, and all messages once the user keeps it', async () => {
    const hook = await bridge('Bridge kept group', { replies: true, dms: false })
    const [task, group] = [await quietTask(), freshGroup()]
    await agentMessages(task, group)
    await closeWindow(task)
    const [started] = await listed(task)
    expect(started).toMatchObject({ lifetime: 'day', every: false })
    await post(hook, bridgeMessage(group, { sender: other }))
    expect(await queued(task)).toBe(0)

    const kept = await lifetime(task, started?.id ?? 0, 'kept')
    expect(kept).toMatchObject({ lifetime: 'kept', every: true })
    await post(hook, bridgeMessage(group, { sender: other }))
    await post(hook, bridgeMessage(group, { sender: other, quotedMessageId: '3EB0DDDD', quotedIsFromMe: false }))
    await post(hook, bridgeMessage(group, { isFromMe: true }))
    expect(await queued(task)).toBe(2)

    await lifetime(task, started?.id ?? 0, 'week')
    await closeWindow(task)
    await post(hook, bridgeMessage(group, { sender: other }))
    expect(await queued(task)).toBe(2)
  })

  it('hands a watched group at most the hourly cap and records the rest unsent', async () => {
    const hook = await bridge('Bridge busy group', { replies: true, dms: false })
    const [task, group] = [await quietTask(), freshGroup()]
    await data(await api('POST', `/tasks/${task}/threads`, { place: group }))
    for (let i = 0; i < THREAD_RATE + 3; i += 1) {
      await post(hook, bridgeMessage(group, { sender: other }))
    }
    await settle()
    const outcomes = await sql<{ outcome: string; n: number }[]>`SELECT r.outcome, count(*)::int AS n
      FROM thread_reply r JOIN thread_follow f ON f.id = r.follow_id WHERE f.task_id = ${task} GROUP BY r.outcome`
    expect(Object.fromEntries(outcomes.map((row) => [row.outcome, row.n]))).toEqual({ queued: THREAD_RATE, rate: 3 })
    const [row] = await listed(task)
    expect(row).toMatchObject({ every: true, replies: THREAD_RATE })
  })

  it('writes each followed chat with its mode, by the switches on, and nothing for archived agents', async () => {
    const hook = await bridge('Bridge watch file', { replies: true, dms: false })
    const [watcher, replier, archived] = [await quietTask(), await quietTask(), await quietTask()]
    const [watched, replied, gone, person] = [freshGroup(), freshGroup(), freshGroup(), freshPerson()]
    await data(await api('POST', `/tasks/${watcher}/threads`, { place: watched }))
    await agentMessages(replier, replied)
    await agentMessages(replier, watched)
    await agentMessages(replier, person)
    await data(await api('POST', `/tasks/${archived}/threads`, { place: gone }))
    await sql`UPDATE task SET archived_at = ${new Date().toISOString()} WHERE id = ${archived}`
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'seti-watch-')), 'whatsapp', 'watched.json')

    await writeWatchFile(file)
    const mine = (chats: WatchedChat[]) => chats.filter((chat) => [watched, replied, gone, person].includes(chat.jid))
    expect(mine(readWatch(file).chats)).toEqual(
      [
        { jid: watched, mode: 'all' },
        { jid: replied, mode: 'replies' },
      ].sort((a, b) => a.jid.localeCompare(b.jid)),
    )
    expect(fs.statSync(file).mode & 0o777).toBe(0o600)

    await data(await api('PUT', `/channels/${hook.channel.id}/threads`, { dms: true }))
    await writeWatchFile(file)
    expect(mine(readWatch(file).chats)).toContainEqual({ jid: person, mode: 'replies' })
  })
})
