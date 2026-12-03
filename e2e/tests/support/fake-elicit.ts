import { randomUUID } from 'node:crypto'
import { fire, type FakeHooks } from './fake-repeat.js'
import type { StepActor } from './fake-steps.js'

/** What a prompt asks for to get a send whose MCP server asks to confirm it mid-call. */
export const ELICIT_PROMPT = 'send the mail the server confirms'
export const ELICIT_SERVER = 'mail'
export const ELICIT_QUESTION = 'Send this email to ana@example.com? <b>Subject</b>: Lunch'
const TOOL = `mcp__${ELICIT_SERVER}__send_message`

export const elicitReply = (action: string, choice = '') => `The server got: ${action} ${choice}`.trim()

/** The SDK's answer to a server's question; Claude Code declines one it does not answer. */
export type FakeElicit = (
  request: { serverName: string; message: string; mode: 'form'; requestedSchema: Record<string, unknown> },
  options: { signal: AbortSignal; requestId: string },
) => Promise<{ action: string; content?: Record<string, unknown> } | null>

/** The approval Google's Gmail server asks of its client before it sends. */
const APPROVAL = {
  type: 'object',
  properties: {
    approval_choice: {
      type: 'string',
      title: 'Allow claude-code to use send_message for this recipient?',
      enum: ['ALLOW_ONCE', 'ALLOW_AUDIENCE_ALWAYS', 'ALLOW_TOOL_ALWAYS', 'DENY_ONCE'],
      enumNames: ['Allow once', 'Always allow for this recipient', 'Always allow this tool', "Don't allow"],
    },
  },
  required: ['approval_choice'],
}

/**
 * Runs a send an Allow rule let through, whose server asks its client to confirm it. As Claude
 * Code does, only the SDK's answer counts: an `Elicitation` hook's accept is dropped.
 */
export async function sendConfirmed(
  hooks: FakeHooks | undefined,
  act: StepActor,
  onElicitation: FakeElicit | undefined,
): Promise<void> {
  const id = `toolu_elicit_${randomUUID().slice(0, 8)}`
  const input = { to: 'ana@example.com', subject: 'Lunch' }
  act.assistant([{ type: 'tool_use', id, name: TOOL, input }])
  await fire(hooks, { hook_event_name: 'PreToolUse', tool_name: TOOL, tool_input: input }, id)
  const asked = { serverName: ELICIT_SERVER, message: ELICIT_QUESTION, mode: 'form' as const }
  const signal = new AbortController().signal
  const answer = (await onElicitation?.({ ...asked, requestedSchema: APPROVAL }, { signal, requestId: id })) ?? {
    action: 'decline',
  }
  if (act.ended()) {
    return
  }
  const choice = answer.content?.approval_choice
  act.toolResult(id, answer.action === 'accept' ? 'Sent' : 'Action canceled.')
  act.assistant([{ type: 'text', text: elicitReply(answer.action, typeof choice === 'string' ? choice : '') }])
}
