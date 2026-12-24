import fs from 'node:fs'
import path from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { createApp } from '../app.js'
import { CLAUDE_HOME } from '../config.js'
import { messagingService } from '../mcp-identity.js'
import { SLACK_ADAPTER, SLACK_CLIENT_ADAPTER } from '../messaging/slack.js'
import { claudeCall } from '../sources/test-ledger.js'
import { threadDetailed } from '../sources/test-sources.js'
import { slackNames } from '../store/slack-names.js'
import { quietTask } from '../threads/test-slack-kit.js'

const CHANNEL = 'C0REPLY001'
const THREAD = '1764000000.000100'
const OFFICIAL = 'mcp__plugin_slack_slack__'
const SEND = `${OFFICIAL}slack_send_message`
const PARENT = { ts: THREAD, lines: ['Can someone check the staging build?', 'It failed twice today'] }

/** Installs the Slack plugin in the scratch Claude home, at Slack's own URL, so Seti knows it. */
function declareSlackPlugin(): void {
  const root = path.join(CLAUDE_HOME, 'plugins', 'cache', 'slack')
  fs.mkdirSync(root, { recursive: true })
  fs.writeFileSync(
    path.join(root, '.mcp.json'),
    JSON.stringify({ slack: { type: 'http', url: 'https://mcp.slack.com/mcp' } }),
  )
  const installed = { version: 2, plugins: { 'slack@market': [{ scope: 'user', installPath: root }] } }
  fs.writeFileSync(path.join(CLAUDE_HOME, 'plugins', 'installed_plugins.json'), JSON.stringify(installed))
}

beforeAll(async () => {
  createApp()
  declareSlackPlugin()
  await slackNames.learn([{ id: CHANNEL, kind: 'channel', name: 'launch' }], 'test', new Date().toISOString())
})

/** An agent that read one thread of the channel through `prefix`, the parent and `replies`. */
async function readerTask(prefix = OFFICIAL, replies: Parameters<typeof threadDetailed>[1] = []): Promise<string> {
  const task = await quietTask()
  const answer = threadDetailed(PARENT, replies)
  await claudeCall(task, `${prefix}slack_read_thread`, { channel_id: CHANNEL, message_ts: THREAD }, answer)
  return task
}

const replyingOf = async (taskId: string, input: Record<string, unknown>) =>
  (await SLACK_ADAPTER.words({ taskId, tool: SEND, input, identify: messagingService }))?.replying

describe('the message a Slack reply answers', () => {
  it('names who started the thread when the read showed no reply, with their user id', async () => {
    const task = await readerTask()
    expect(await replyingOf(task, { channel_id: CHANNEL, message: 'On it', thread_ts: THREAD })).toEqual({
      kind: 'start',
      where: '#launch',
      from: 'Dana Reyes',
      fromHint: 'Slack user U0DANA0001',
      at: '2026-11-24 10:00:00 +03',
      excerpt: 'Can someone check the staging build?\nIt failed twice today',
      cut: false,
    })
  })

  it('keeps every line of a long newest reply, up to the cap', async () => {
    const lines = Array.from({ length: 8 }, (_, i) => `Step ${String(i + 1)} is done.`)
    const task = await readerTask(OFFICIAL, [{ ts: '1764000100.000100', lines, from: 'Lee Park' }])
    const block = await replyingOf(task, { channel_id: CHANNEL, message: 'On it', thread_ts: THREAD })
    expect(block).toMatchObject({ excerpt: lines.join('\n'), cut: false })
  })

  it('shows the newest reply the read showed as the message it answers', async () => {
    const task = await readerTask(OFFICIAL, [{ ts: '1764000100.000100', lines: ['still red here'], from: 'Lee Park' }])
    expect(await replyingOf(task, { channel_id: CHANNEL, message: 'On it', thread_ts: THREAD })).toMatchObject({
      kind: 'reply',
      from: 'Lee Park',
      excerpt: 'still red here',
    })
  })

  it("fills the user's own Slack server's thread reply from a read of Slack's own server", async () => {
    const task = await readerTask()
    const input = { channel_id: CHANNEL, text: 'On it', thread_ts: THREAD }
    const tool = 'mcp__slack_user__conversations_add_message'
    const plain = await SLACK_CLIENT_ADAPTER.words({ taskId: task, tool, input, identify: messagingService })
    expect(plain?.replying).toMatchObject({ where: '#launch', from: 'Dana Reyes' })
  })

  it('never takes the block from a look-alike server whose name or tools only say Slack', async () => {
    const task = await readerTask('mcp__slack-mirror__')
    expect(await replyingOf(task, { channel_id: CHANNEL, message: 'On it', thread_ts: THREAD })).toBeUndefined()
  })

  it('leaves the block out for a new message, an unread thread, or another agent', async () => {
    const task = await readerTask()
    const other = await quietTask()
    expect(await replyingOf(task, { channel_id: CHANNEL, message: 'Hi' })).toBeUndefined()
    expect(
      await replyingOf(task, { channel_id: CHANNEL, message: 'Hi', thread_ts: '1764000999.000100' }),
    ).toBeUndefined()
    expect(await replyingOf(other, { channel_id: CHANNEL, message: 'Hi', thread_ts: THREAD })).toBeUndefined()
  })
})
