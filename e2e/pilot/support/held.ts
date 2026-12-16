import type { Stack } from './stack.js'

/** One invented held call, as Seti lists it under permissions, with the plain words Seti gives. */
type Held = Record<string, unknown>

const base = (id: string, tool: string, input: Record<string, unknown>, summary: string): Held => ({
  id,
  task_id: 'pilot-task',
  task_title: 'Release notes',
  tool_name: tool,
  kind: 'tool',
  summary,
  description: null,
  input: JSON.stringify(input),
  reason: null,
  prs: [],
  digest: `digest-${id}`,
  created_at: new Date().toISOString(),
  timeout_at: null,
})

const sent = (text: string, message: string, extra: Record<string, unknown> = {}) => ({
  actions: [{ text, title: null, quoted: false }],
  note: null,
  warn: false,
  quick: true,
  message,
  sends: true,
  edit: null,
  email: null,
  others: 0,
  steps: null,
  accounted: true,
  ...extra,
})

const NOTES = 'Notes for 2.4 are out'

/** A plain text message to a Slack channel, sent by the user's own Slack client. */
export const SLACK_SEND: Held = {
  ...base(
    'pilot-slack-0001',
    'mcp__slack-user__conversations_add_message',
    { channel_id: '#release-notes', text: NOTES, content_type: 'text/plain' },
    `Send to #release-notes: ${NOTES}`,
  ),
  plain: sent('Send to #release-notes', NOTES, { format: 'Plain text' }),
}

/** An email through Gmail. */
export const MAIL_SEND: Held = {
  ...base(
    'pilot-mail-0002',
    'mcp__gmail__send_message',
    { to: ['ana@example.com'], subject: 'Release 2.4', body: NOTES, mimeType: 'text/plain' },
    `Email ana@example.com: ${NOTES}`,
  ),
  plain: sent('Email ana@example.com', NOTES, {
    email: {
      to: ['ana@example.com'],
      cc: [],
      bcc: [],
      subject: 'Release 2.4',
      thread: null,
      answered: null,
      attachments: [],
      signature: true,
    },
  }),
}

/** A squash merge of a pull request. */
export const GITHUB_MERGE: Held = {
  ...base(
    'pilot-merge-0003',
    'Bash',
    { command: 'gh pr merge 582 -R acme/web --squash' },
    'gh pr merge 582 -R acme/web --squash',
  ),
  plain: {
    ...sent('Merge acme/web#582 by squash', ''),
    actions: [{ text: 'Merge acme/web#582 by squash', title: 'Release notes for 2.4', quoted: false }],
    message: null,
    sends: false,
    note: 'CI passing',
  },
}

/** Makes the EA see these held calls, beside any Seti holds, on its next look at what waits. */
export async function holdRequests(stack: Stack, rows: Held[]): Promise<void> {
  await fetch(`${stack.fakes}/pilot/requests`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(rows),
  })
}
