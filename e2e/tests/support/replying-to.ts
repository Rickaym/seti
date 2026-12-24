import type { Locator } from '@playwright/test'
import { SLACK_CHANNEL } from './fake-permission.js'
import { expect } from './fixtures.js'
import { GMAIL_REPLY } from './gmail-sends.js'
import { SLACK_SEND } from './request-sends.js'

const THREAD_TS = '1764000000.000100'

/** A reply to one sender, after the agent read the message it answers with its plain text. */
export const MAIL_REPLY = {
  tool: GMAIL_REPLY,
  input: { messageId: 'm-venue', to: ['bo@example.com'], body: 'Confirmed for Friday.' },
  read: {
    tool: GMAIL_REPLY.replace('__reply', '__get_message'),
    input: { messageId: 'm-venue' },
    result: {
      id: 'm-venue',
      subject: 'Re: Offsite venue',
      sender: 'Bo Lin <bo@example.com>',
      date: 'Tue, 2 Dec 2026 09:30',
      plaintextBody: 'Can you confirm the venue by Friday?\nThe room holds twenty.\n\n> an older message',
    },
  },
}

const PARENT_LINES = [
  '',
  '=== THREAD PARENT MESSAGE ===',
  'From: Dana Reyes <dana@example.com> (U0E2EDANA1)',
  'Time: 2026-11-24 10:00:00 +03',
  `Message TS: ${THREAD_TS}`,
  '> Is the staging deploy safe to promote?',
  '> Two checks were flaky this morning.',
]

/** A thread as Slack's server answers a detailed read: the parent message, then its replies. */
const threadAnswer = (replies: readonly string[][]) => ({
  messages: [
    ...PARENT_LINES,
    '',
    `=== THREAD REPLIES (${String(replies.length)} total) ===`,
    ...replies.flatMap((reply, i) => ['', `--- Reply ${String(i + 1)} of ${String(replies.length)} ---`, ...reply]),
  ].join('\n'),
  pagination_info: 'There are no more messages in this thread.',
})

const LEE_REPLY = [
  'From: Lee Park <lee@example.com> (U0E2ELEE01)',
  'Time: 2026-11-24 10:05:00 +03',
  'Message TS: 1764000300.000100',
  '> Both checks pass on a rerun.',
]

/** A reply in a Slack thread, after the agent read the thread and its replies with Slack's server. */
export const SLACK_THREAD_REPLY = {
  tool: SLACK_SEND,
  input: { channel_id: SLACK_CHANNEL, message: 'Yes, promote it.', thread_ts: THREAD_TS },
  read: {
    tool: 'mcp__plugin_slack_slack__slack_read_thread',
    input: { channel_id: SLACK_CHANNEL, message_ts: THREAD_TS },
    result: threadAnswer([LEE_REPLY]),
  },
}

/** The same reply when the thread the agent read has no replies yet. */
export const SLACK_NEW_THREAD_REPLY = {
  ...SLACK_THREAD_REPLY,
  read: { ...SLACK_THREAD_REPLY.read, result: threadAnswer([]) },
}

/** The same reply when the agent read nothing of the thread first. */
export const UNREAD_THREAD_REPLY = { channel_id: SLACK_CHANNEL, message: 'On it.', thread_ts: '1764000900.000100' }

/** The email block: the thread's subject, the sender by address, the date and the first lines. */
export async function expectMailBlock(card: Locator): Promise<void> {
  const block = card.getByTestId('replying-to')
  await expect(block).toContainText('Replying to')
  await expect(block.getByTestId('replying-where')).toHaveText('Offsite venue')
  await expect(block.getByTestId('replying-from')).toHaveText('bo@example.com ("Bo Lin"), Tue, 2 Dec 2026 09:30')
  await expect(block.getByTestId('replying-excerpt')).toHaveText(
    'Can you confirm the venue by Friday?\nThe room holds twenty.',
  )
  await expect(card).not.toContainText('In reply to')
  await expect(card).not.toContainText('an older message')
}

/** The Slack block: the newest reply the read showed, its author with their user id behind a hint. */
export async function expectSlackBlock(card: Locator): Promise<void> {
  const block = card.getByTestId('replying-to')
  await expect(block).toContainText('Replying to')
  await expect(block.getByTestId('replying-where')).toHaveText('#deploys')
  await expect(block.getByTestId('replying-from')).toHaveText('Lee Park, 2026-11-24 10:05:00 +03')
  await expect(block.getByTestId('replying-sender')).toHaveText('Lee Park')
  await expect(block.getByTestId('replying-excerpt')).toHaveText('Both checks pass on a rerun.')
}

/** When the read showed only the thread's first message, the block says who started the thread. */
export async function expectThreadStartBlock(card: Locator): Promise<void> {
  const block = card.getByTestId('replying-to')
  await expect(block).toContainText('Thread started by')
  await expect(block).not.toContainText('Replying to')
  await expect(block.getByTestId('replying-from')).toHaveText('Dana Reyes, 2026-11-24 10:00:00 +03')
  await expect(block.getByTestId('replying-excerpt')).toContainText('Is the staging deploy safe to promote?')
}
