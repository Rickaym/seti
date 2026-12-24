import { beforeAll, describe, expect, it } from 'vitest'
import { createApp } from '../app.js'
import { SLACK_ADAPTER, SLACK_CLIENT_ADAPTER } from '../messaging/slack.js'
import { claudeCall } from '../sources/test-ledger.js'
import { threadDetailed } from '../sources/test-sources.js'
import { slackNames } from '../store/slack-names.js'
import { quietTask } from '../threads/test-slack-kit.js'

beforeAll(() => {
  createApp()
})

const CHANNEL = 'C0REPLY001'
const THREAD = '1764000000.000100'
const OFFICIAL = 'mcp__plugin_slack_slack__'

/** An agent that read one thread of the channel with Slack's own server. */
async function readerTask(): Promise<string> {
  const task = await quietTask()
  await slackNames.learn([{ id: CHANNEL, kind: 'channel', name: 'launch' }], 'test', new Date().toISOString())
  const parent = { ts: THREAD, lines: ['Can someone check the staging build?', 'It failed twice today'] }
  const answer = threadDetailed(parent, [{ ts: '1764000100.000100', lines: ['looking'], from: 'Lee Park' }])
  await claudeCall(task, `${OFFICIAL}slack_read_thread`, { channel_id: CHANNEL, message_ts: THREAD }, answer)
  return task
}

describe('the message a Slack reply answers', () => {
  it("shows the thread's first message from the agent's own read, with the channel's name", async () => {
    const task = await readerTask()
    const input = { channel_id: CHANNEL, message: 'On it', thread_ts: THREAD }
    const plain = await SLACK_ADAPTER.words({ taskId: task, tool: `${OFFICIAL}slack_send_message`, input })
    expect(plain?.replying).toEqual({
      where: '#launch',
      from: 'Dana Reyes',
      at: '2026-11-24 10:00:00 +03',
      excerpt: 'Can someone check the staging build?\nIt failed twice today',
    })
  })

  it("fills the user's own Slack server's thread reply from the same read", async () => {
    const task = await readerTask()
    const input = { channel_id: CHANNEL, text: 'On it', thread_ts: THREAD }
    const tool = 'mcp__slack_user__conversations_add_message'
    const plain = await SLACK_CLIENT_ADAPTER.words({ taskId: task, tool, input })
    expect(plain?.replying).toMatchObject({ where: '#launch', from: 'Dana Reyes' })
  })

  it('leaves the block out for a new message, an unread thread, or another agent', async () => {
    const task = await readerTask()
    const other = await quietTask()
    const tool = `${OFFICIAL}slack_send_message`
    const send = async (taskId: string, input: Record<string, unknown>) =>
      (await SLACK_ADAPTER.words({ taskId, tool, input }))?.replying
    expect(await send(task, { channel_id: CHANNEL, message: 'Hi' })).toBeUndefined()
    expect(await send(task, { channel_id: CHANNEL, message: 'Hi', thread_ts: '1764000999.000100' })).toBeUndefined()
    expect(await send(other, { channel_id: CHANNEL, message: 'Hi', thread_ts: THREAD })).toBeUndefined()
  })
})
