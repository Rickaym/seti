import { editClaudeConfig } from './config-file.js'

/** A Gmail server under a name of the user's own; Seti knows it as Gmail by its host alone. */
const SERVER = 'mail'

export const GMAIL_SEND = `mcp__${SERVER}__send_message`
export const GMAIL_REPLY = `mcp__${SERVER}__reply`
export const GMAIL_DRAFT = `mcp__${SERVER}__create_draft`
export const GMAIL_FILTER = `mcp__${SERVER}__create_filter`

/**
 * A reply to everyone on a thread, Ana and four more, after the agent read the message it
 * answers, which names the thread's subject.
 */
export const THREAD_REPLY = {
  tool: GMAIL_REPLY,
  input: {
    messageId: 'm-q4',
    to: ['ana@example.com'],
    cc: ['bo@example.com', 'cy@example.com', 'dee@example.com', 'eve@example.com'],
    body: 'The numbers are in the sheet.',
    replyAll: true,
  },
  read: {
    tool: `mcp__${SERVER}__get_message`,
    input: { messageId: 'm-q4' },
    result: { id: 'm-q4', subject: 'Quarterly numbers', from: 'bo@example.com', date: 'Mon, 1 Dec 2026' },
  },
}

/** Declares the server at Google's Gmail MCP host, as the connector catalogue adds it. */
export function declareGmail(): void {
  editClaudeConfig((config) => ({
    ...config,
    mcpServers: {
      ...(config.mcpServers as Record<string, unknown>),
      [SERVER]: { type: 'http', url: 'https://gmailmcp.googleapis.com/mcp/v1' },
    },
  }))
}

/** The owner's own request: a short test email with its HTML twin and the signature. */
export const TEST_EMAIL = {
  to: ['ada@example.com'],
  subject: 'Tset',
  body: 'Hi Ada,\n\nThis is a test of the email request.\n\nThanks',
  htmlBody: '<p>Hi Ada,</p><p>This is a test of the email request.</p><p>Thanks</p>',
  includeSignature: true,
}
