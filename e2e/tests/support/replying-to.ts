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

/** The thread as Slack's server answers a detailed read: the parent message, then one reply. */
const threadAnswer = {
  messages: [
    '',
    '=== THREAD PARENT MESSAGE ===',
    'From: Dana Reyes <dana@example.com> (U0E2EDANA1)',
    'Time: 2026-11-24 10:00:00 +03',
    `Message TS: ${THREAD_TS}`,
    '> Is the staging deploy safe to promote?',
    '> Two checks were flaky this morning.',
    '',
    '=== THREAD REPLIES (1 total) ===',
    '',
    '--- Reply 1 of 1 ---',
    'From: Lee Park <lee@example.com> (U0E2ELEE01)',
    'Time: 2026-11-24 10:05:00 +03',
    'Message TS: 1764000300.000100',
    '> looking now',
  ].join('\n'),
  pagination_info: 'There are no more messages in this thread.',
}

/** A reply in a Slack thread, after the agent read the thread with Slack's own server. */
export const SLACK_THREAD_REPLY = {
  tool: SLACK_SEND,
  input: { channel_id: SLACK_CHANNEL, message: 'Yes, promote it.', thread_ts: THREAD_TS },
  read: {
    tool: 'mcp__plugin_slack_slack__slack_read_thread',
    input: { channel_id: SLACK_CHANNEL, message_ts: THREAD_TS },
    result: threadAnswer,
  },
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

/** The Slack block: the channel by name, the parent's author and time, and its first lines. */
export async function expectSlackBlock(card: Locator): Promise<void> {
  const block = card.getByTestId('replying-to')
  await expect(block).toContainText('Replying to')
  await expect(block.getByTestId('replying-where')).toHaveText('#deploys')
  await expect(block.getByTestId('replying-from')).toHaveText('Dana Reyes, 2026-11-24 10:00:00 +03')
  await expect(block.getByTestId('replying-excerpt')).toContainText('Is the staging deploy safe to promote?')
  await expect(block).not.toContainText('looking now')
}
