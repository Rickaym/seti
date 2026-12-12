import type { AnswerPermissionInput, PermissionRequest } from '@seti/shared'
import { describe, expect, it, vi } from 'vitest'
import { HttpError } from './http.js'
import { withFields } from './permission-edits.js'
import { answerFields } from './permission-text.js'
import { plainSlack } from './policy/plain-slack.js'

vi.mock('./request-plain-call.js', async () => {
  const slack = await import('./policy/plain-slack.js')
  const names = new Map([['C0123456789', 'general']])
  return {
    plainCall: async (_task: string, tool: string, input: Record<string, unknown>) =>
      Promise.resolve(slack.plainSlack(tool, input, { names, staleSince: null, fileName: () => null })),
  }
})

const TOOL = 'mcp__slack__slack_send_message'
const ORIGINAL = { channel_id: 'C0123456789', message: 'Deploy is dnoe', thread_ts: '1700000000.000100' }
const look = { names: new Map([['C0123456789', 'general']]), staleSince: null, fileName: () => null }

const request = (editable = true): PermissionRequest => ({
  id: 'r1',
  task_id: 't1',
  tool_name: TOOL,
  call_id: null,
  kind: 'tool',
  summary: '',
  description: null,
  input: JSON.stringify(ORIGINAL),
  reason: null,
  caution: null,
  suggestions: [],
  narrow: null,
  editable,
  prs: [],
  plain: plainSlack(TOOL, ORIGINAL, look),
  state: 'pending',
  message: null,
  edited: [],
  created_at: '2026-12-02T10:00:00Z',
  decided_at: null,
  timeout_at: null,
  timed_out: false,
})

const answer = async (input: AnswerPermissionInput, req = request()) => answerFields(req, ORIGINAL, input)

const refusal = async (input: AnswerPermissionInput, req = request()) => {
  const error = await answer(input, req).catch((e: unknown) => e)
  expect(error).toBeInstanceOf(HttpError)
  return error instanceof HttpError ? { status: error.status, message: error.message } : null
}

describe("a send's message edited in place", () => {
  it('changes only the message argument; the channel and thread stay as the agent sent them', async () => {
    const fields = await answer({ decision: 'allow', text: 'Deploy is done' })
    expect(fields).toEqual({ message: 'Deploy is done' })
    expect(withFields(ORIGINAL, fields)).toEqual({ ...ORIGINAL, message: 'Deploy is done' })
  })

  it('names the upload comment as the field an upload edits', () => {
    const upload = { channel_id: 'C0123456789', file_id: 'F0123456789', initial_comment: 'Here it is' }
    expect(plainSlack('mcp__slack__slack_complete_file_upload', upload, look)?.edit?.field).toBe('initial_comment')
  })

  it('refuses an empty message', async () => {
    expect(await refusal({ decision: 'allow', text: '  \n ' })).toEqual({
      status: 400,
      message: 'A message cannot be empty',
    })
  })

  it('refuses a message longer than the destination takes, saying the limit', async () => {
    const refused = await refusal({ decision: 'allow', text: 'a'.repeat(40_001) })
    expect(refused).toEqual({ status: 400, message: 'The message has 40,001 characters; it can have at most 40,000' })
  })

  it('refuses a broadcast the edit adds unless the user saw the careful card', async () => {
    const refused = await refusal({ decision: 'allow', text: 'Deploy is done @here' })
    expect(refused?.status).toBe(409)
    expect(refused?.message).toContain('Notifies everyone in #general')
    expect(await answer({ decision: 'allow', text: 'Deploy is done @here', careful: true })).toEqual({
      message: 'Deploy is done @here',
    })
  })

  it("checks nothing on a deny, which only shows the agent the user's text", async () => {
    expect(await answer({ decision: 'deny', text: '' })).toEqual({ message: '' })
  })

  it('refuses text with fields, and text on a request whose call cannot be edited', async () => {
    expect((await refusal({ decision: 'allow', text: 'x', fields: { message: 'y' } }))?.status).toBe(400)
    expect((await refusal({ decision: 'allow', text: 'x' }, request(false)))?.status).toBe(409)
  })

  it('keeps the fields of the full Edit form as they are', async () => {
    expect(await answer({ decision: 'allow', fields: { thread_ts: '1700000000.000200' } })).toEqual({
      thread_ts: '1700000000.000200',
    })
  })
})
