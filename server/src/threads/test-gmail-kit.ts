/**
 * Shapes Google's Gmail MCP server really sends, read from live answers on 2026-12-03 with every
 * value replaced: a plain-text get_thread message, and the confirmation it asks before a read.
 */

let ids = 0
/** A fresh 16-digit hex id, as Gmail gives messages and threads. */
export const gmailId = () => `19ae4c0f${String(++ids).padStart(8, '0')}`

/** A reply as Gmail's plain text carries it: new words, the attribution, the quoted mail. */
const REPLY_BODY = [
  'Thursday works.',
  '',
  'On Thu, Dec 3, 2026 at 6:02 PM Ops Desk <ops@example.org> wrote:',
  '',
  '> Can we meet this week?',
  '>',
  '> Ops Desk',
].join('\n')

/** One message of a get_thread answer in the PLAIN_TEXT format, from Dana unless fields say so. */
export function gmailMessage(fields: Record<string, unknown> = {}): Record<string, unknown> {
  const at = Date.now() + 60_000
  return {
    addressDisplayNames: [
      { displayName: 'Dana Smith', emailAddress: 'dana@example.com' },
      { displayName: 'Ops Desk', emailAddress: 'ops@example.org' },
    ],
    date: new Date(at).toISOString().replace(/\.\d+Z$/, 'Z'),
    historyId: '123456',
    id: gmailId(),
    internalDate: String(at),
    labelIds: ['UNREAD', 'IMPORTANT', 'CATEGORY_PERSONAL', 'INBOX'],
    plaintextBody: REPLY_BODY,
    sender: 'dana@example.com',
    sizeEstimate: 5120,
    snippet: 'Thursday works. On Thu, Dec 3, 2026 at 6:02 PM Ops Desk &lt;ops@example.org&gt; wrote: &gt; Can we',
    subject: 'Re: Planning',
    threadId: 'thread',
    toRecipients: ['ops@example.org'],
    viewUrl: 'https://mail.google.com/mail/u/0/#all/19ae4c0f00000000',
    ...fields,
  }
}

/** The agent's own send in the thread, as get_thread lists it. */
export const ownMessage = (fields: Record<string, unknown> = {}) =>
  gmailMessage({
    addressDisplayNames: [{ displayName: 'Ops Desk', emailAddress: 'ops@example.org' }],
    labelIds: ['SENT'],
    plaintextBody: 'Can we meet this week?\n\nOps Desk',
    sender: 'ops@example.org',
    toRecipients: ['dana@example.com'],
    ...fields,
  })

/** A get_thread answer's structured content. */
export const gmailThread = (id: string, messages: unknown[]) => ({
  id,
  messageCount: messages.length,
  messages,
  viewUrl: `https://mail.google.com/mail/u/0/#all/${id}`,
})

/** The confirmation Google asks before Seti reads mail from outside the account. */
export const READ_CONFIRMATION = {
  approval_choice: {
    method: 'elicitation/create',
    params: {
      mode: 'form',
      message: 'This agent wants to read **"Re: Planning"** from an external user. Do you want to allow this?',
      requestedSchema: {
        properties: {
          approval_choice: {
            enum: ['ALLOW_ONCE', 'ALLOW_RESOURCE_ALWAYS', 'ALLOW_TOOL_ALWAYS', 'DENY_ONCE'],
            enumNames: ['Allow once', 'Always allow for this email', 'Always allow this tool', "Don't allow"],
            title: 'Allow seti-mail-replies to use get_thread for this email?',
            type: 'string',
          },
        },
        required: ['approval_choice'],
        type: 'object',
      },
    },
  },
}

/** What Google answers a client that cannot confirm a read. */
export const NO_CONFIRMATION_TEXT =
  'Action could not be completed. This action requires user confirmation, which this client does not support. ' +
  'Use a client that supports form elicitation to perform this action.'
