import { randomUUID } from 'node:crypto'
import { fire, type FakeHooks } from './fake-repeat.js'
import type { StepActor } from './fake-steps.js'

/** What a prompt asks for to get a send whose MCP server asks to confirm it mid-call. */
export const ELICIT_PROMPT = 'send the mail the server confirms'
export const ELICIT_SERVER = 'mail'
export const ELICIT_QUESTION = 'Send this email to ana@example.com? <b>Subject</b>: Lunch'
const TOOL = `mcp__${ELICIT_SERVER}__send_message`

export const elicitReply = (action: string) => `The server got: ${action}`

/** Runs a send an Allow rule let through, whose server asks its client to confirm it. */
export async function sendConfirmed(hooks: FakeHooks | undefined, act: StepActor): Promise<void> {
  const id = `toolu_elicit_${randomUUID().slice(0, 8)}`
  const input = { to: 'ana@example.com', subject: 'Lunch' }
  act.assistant([{ type: 'tool_use', id, name: TOOL, input }])
  await fire(hooks, { hook_event_name: 'PreToolUse', tool_name: TOOL, tool_input: input }, id)
  const asked = {
    hook_event_name: 'Elicitation',
    mcp_server_name: ELICIT_SERVER,
    message: ELICIT_QUESTION,
    mode: 'form',
    requested_schema: { type: 'object', properties: {} },
  }
  const outputs = await fire(hooks, asked, id)
  if (act.ended()) {
    return
  }
  const answer = outputs.map((output) => output.hookSpecificOutput as { action?: string } | undefined).find(Boolean)
  const action = answer?.action ?? 'decline'
  act.toolResult(id, action === 'accept' ? 'Sent' : 'Action canceled.')
  act.assistant([{ type: 'text', text: elicitReply(action) }])
}
