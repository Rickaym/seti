import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import { auditQuery, projectClaude } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { createApp } from '../app.js'
import { tasks } from '../db.js'
import { auditEvents } from '../store/audit.js'
import { threadReplies } from '../store/thread-replies.js'
import { threadFollows } from '../store/threads.js'
import { USER_AUTH } from '../test-auth.js'
import { followSentThreads, THREAD_CAP } from './follow.js'

const SEND = 'mcp__plugin_slack_slack__slack_send_message'

let count = 0
async function newTask(): Promise<string> {
  const id = `thread-task-${String(++count)}`
  await tasks.insert({ id, title: id, repo_id: null, cwd: '/tmp', worktree: false, pr_urls: [] })
  return id
}

const ts = (n: number) => `17000${String(n).padStart(5, '0')}.000100`
const link = (channel: string, n: number) => `https://acme.slack.com/archives/${channel}/p${ts(n).replace('.', '')}`

/** The agent sends one Slack message and Seti ingests the call and its result. */
async function send(taskId: string, channel: string, n: number, threadTs?: string): Promise<void> {
  const id = `call-${taskId}-${channel}-${String(n)}`
  const input = {
    channel_id: channel,
    message: 'private words',
    ...(threadTs === undefined ? {} : { thread_ts: threadTs }),
  }
  const use = {
    type: 'assistant',
    parent_tool_use_id: null,
    message: { content: [{ type: 'tool_use', id, name: SEND, input }] },
  }
  const result = {
    type: 'user',
    parent_tool_use_id: null,
    message: { content: [{ type: 'tool_result', tool_use_id: id, content: `Sent ${link(channel, n)}` }] },
  }
  await followSentThreads(taskId, projectClaude(use as unknown as SDKMessage))
  await followSentThreads(taskId, projectClaude(result as unknown as SDKMessage))
}

const events = async (taskId: string) =>
  (await auditEvents.page(auditQuery.parse({ kind: 'task', limit: 200 }))).events.filter((e) => e.subject_id === taskId)

const kinds = async (taskId: string) => (await events(taskId)).map((e) => e.kind)

describe('followSentThreads', () => {
  it('follows the thread of each message the agent sends, once, and keeps no text', async () => {
    const task = await newTask()
    await send(task, 'C0PROJ1234', 1)
    await send(task, 'C0PROJ1234', 2, ts(1))
    const [thread] = await threadFollows.forTask(task)
    expect(thread).toMatchObject({
      service: 'slack',
      space: 'acme',
      channel: 'C0PROJ1234',
      thread: ts(1),
      since: ts(1),
    })
    expect(thread?.url).toBe(link('C0PROJ1234', 1))
    expect(await kinds(task)).toEqual(['task.thread_followed'])
    const audited = JSON.stringify(await events(task))
    expect(audited).not.toContain('private words')
  })

  it('keeps one follow and one notice however often and however the agent names a thread', async () => {
    const task = await newTask()
    await send(task, 'C0SAME1234', 10)
    await send(task, 'C0SAME1234', 11, ts(10))
    await send(task, 'C0SAME1234', 12, ts(11))
    const reply = { service: 'slack', container: 'C0SAME1234', thread: ts(10), message: ts(13), author: 'U0DANA12345' }
    const inbound = { ...reply, author_name: 'Dana', bot: false, text: 'ok', direct: false, quotes: null }
    const [followed] = await threadReplies.inThread(inbound, ts(10))
    await threadReplies.add(
      { follow: followed?.id ?? 0, msg: inbound, text: 'ok', url: null },
      new Date().toISOString(),
    )
    await send(task, 'C0SAME1234', 14, ts(13))
    expect(await threadFollows.forTask(task)).toMatchObject([{ channel: 'C0SAME1234', thread: ts(10) }])
    expect(await kinds(task)).toEqual(['task.thread_followed'])
  })

  it('keys a Gmail thread in one case, and lets two agents each follow one thread', async () => {
    const [first, second] = [await newTask(), await newTask()]
    const mail = (id: string, message: string) => ({
      service: 'gmail',
      space: '',
      container: id,
      thread: id,
      message,
      url: null,
    })
    const at = new Date().toISOString()
    await threadFollows.recordSend(first, mail('18c0ffee00abcdef', '18c0ffee00abcdef'), at)
    const again = await threadFollows.recordSend(first, mail('18C0FFEE00ABCDEF', '18c0ffee00abcd01'), at)
    expect(again.started).toBe(false)
    await threadFollows.recordSend(second, mail('18c0ffee00abcdef', '18c0ffee00abcd02'), at)
    expect(await threadFollows.forTask(first)).toMatchObject([{ thread: '18c0ffee00abcdef' }])
    expect(await threadFollows.forTask(second)).toMatchObject([{ thread: '18c0ffee00abcdef' }])
  })

  it('lists the threads on the task route', async () => {
    const task = await newTask()
    await send(task, 'C0OTHER123', 3)
    const response = await createApp().request(`/api/tasks/${task}/threads`, {
      headers: { host: 'localhost', ...USER_AUTH },
    })
    expect(response.status).toBe(200)
    const listed = (await response.json()) as { data: { channel: string }[] }
    expect(listed.data.map((t) => t.channel)).toEqual(['C0OTHER123'])
  })

  it(`stops the least recently active thread past ${String(THREAD_CAP)}`, async () => {
    const task = await newTask()
    for (let n = 1; n <= THREAD_CAP + 1; n++) {
      await send(task, 'C0BUSY1234', n)
    }
    const threads = await threadFollows.forTask(task)
    expect(threads.filter((t) => t.stopped_at === null)).toHaveLength(THREAD_CAP)
    expect(threads.find((t) => t.stopped_at !== null)).toMatchObject({ thread: ts(1), stop_reason: 'cap' })
    expect((await kinds(task)).filter((k) => k === 'task.thread_stopped')).toHaveLength(1)
  })

  it("follows a marked Slack client's send by the id its answer names, so replies there match", async () => {
    const task = await newTask()
    const id = `client-${task}`
    const input = { channel_id: '#team-core', text: 'private words', content_type: 'text/plain' }
    const name = 'mcp__slack-user__conversations_add_message'
    const use = {
      type: 'assistant',
      parent_tool_use_id: null,
      message: { content: [{ type: 'tool_use', id, name, input }] },
    }
    const content = `Successfully posted message to channel C0TEAMCORE1 (ts=${ts(7)})`
    const result = {
      type: 'user',
      parent_tool_use_id: null,
      message: { content: [{ type: 'tool_result', tool_use_id: id, content }] },
    }
    const identify = async (server: string) =>
      Promise.resolve(server === 'slack-user' ? ('slack-client' as const) : null)
    await followSentThreads(task, projectClaude(use as unknown as SDKMessage), identify)
    await followSentThreads(task, projectClaude(result as unknown as SDKMessage), identify)
    expect(await threadFollows.forTask(task)).toMatchObject([
      { service: 'slack', channel: 'C0TEAMCORE1', thread: ts(7) },
    ])
    const reply = { service: 'slack', container: 'C0TEAMCORE1', thread: ts(7), message: ts(8), author: 'U0DANA12345' }
    const inbound = { ...reply, author_name: 'Dana', bot: false, text: 'thanks', direct: false, quotes: null }
    expect((await threadReplies.inThread(inbound, ts(7))).map((follow) => follow.task_id)).toEqual([task])
  })
})
