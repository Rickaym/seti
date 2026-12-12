import type { AnswerPermissionInput, PermissionRequest } from '@seti/shared'
import { describe, expect, it, vi } from 'vitest'
import { HttpError } from './http.js'
import { withFields } from './permission-edits.js'
import { answerFields, editAdds } from './permission-text.js'
import { plainGmail } from './policy/plain-gmail-manage.js'

vi.mock('./request-plain-call.js', async () => {
  const gmail = await import('./policy/plain-gmail-manage.js')
  return {
    plainCall: async (_task: string, tool: string, input: Record<string, unknown>) =>
      Promise.resolve(gmail.plainGmail(tool, input, { message: () => null })),
  }
})

const TOOL = 'mcp__gmail__send_message'
const ORIGINAL = {
  to: ['ada@example.com'],
  cc: ['bo@example.com'],
  subject: 'Tset',
  body: 'Hi Ada,\nsee you',
  htmlBody: '<p>Hi Ada,<br>see you</p>',
  includeSignature: true,
}

const request = (input: Record<string, unknown> = ORIGINAL): PermissionRequest => ({
  id: 'r1',
  task_id: 't1',
  tool_name: TOOL,
  call_id: null,
  kind: 'tool',
  summary: '',
  description: null,
  input: JSON.stringify(input),
  reason: null,
  caution: null,
  suggestions: [],
  narrow: null,
  editable: true,
  prs: [],
  plain: plainGmail(TOOL, input, { message: () => null }),
  state: 'pending',
  message: null,
  edited: [],
  created_at: '2026-12-02T10:00:00Z',
  decided_at: null,
  timeout_at: null,
  timed_out: false,
})

const answer = async (input: AnswerPermissionInput, original: Record<string, unknown> = ORIGINAL) =>
  answerFields(request(original), original, input)

const refusal = async (input: AnswerPermissionInput, original: Record<string, unknown> = ORIGINAL) => {
  const error = await answer(input, original).catch((e: unknown) => e)
  expect(error).toBeInstanceOf(HttpError)
  return error instanceof HttpError ? error.message : null
}

describe("an email's subject and text edited in place", () => {
  it('changes the subject alone; the recipients, text and HTML stay as the agent sent them', async () => {
    const fields = await answer({ decision: 'allow', subject: 'Test' })
    expect(fields).toEqual({ subject: 'Test' })
    expect(withFields(ORIGINAL, fields)).toEqual({ ...ORIGINAL, subject: 'Test' })
  })

  it('writes the HTML again from an edited text, so text and HTML say the same', async () => {
    const fields = await answer({ decision: 'allow', text: 'Hi Ada,\nsee you <soon>\n\nBo' })
    expect(fields).toEqual({
      body: 'Hi Ada,\nsee you <soon>\n\nBo',
      htmlBody: '<p>Hi Ada,<br>see you &lt;soon&gt;</p><p>Bo</p>',
    })
    const call = withFields(ORIGINAL, fields)
    expect(call).toMatchObject({ to: ORIGINAL.to, cc: ORIGINAL.cc, subject: 'Tset', includeSignature: true })
  })

  it('leaves out HTML the call never had', async () => {
    const plainOnly = { to: ['ada@example.com'], body: 'Hi' }
    expect(await answer({ decision: 'allow', text: 'Hello' }, plainOnly)).toEqual({ body: 'Hello' })
  })

  it('sets a subject the agent left out, and allows an empty one', async () => {
    const bare = { to: ['ada@example.com'], body: 'Hi' }
    expect(editAdds(request(bare))).toEqual(['subject'])
    const fields = await answer({ decision: 'allow', subject: 'Hello' }, bare)
    expect(withFields(bare, fields, editAdds(request(bare)))).toEqual({ ...bare, subject: 'Hello' })
    expect(await answer({ decision: 'allow', subject: '' })).toEqual({ subject: '' })
  })

  it('refuses an empty text and a subject over more than one line', async () => {
    expect(await refusal({ decision: 'allow', text: '  ' })).toBe('A message cannot be empty')
    expect(await refusal({ decision: 'allow', subject: 'Hi\nBcc: eve@example.org' })).toBe('A subject is one line')
  })

  it('refuses a subject on a reply, which sets none', async () => {
    const reply = { messageId: 'm1', body: 'Thanks' }
    const error = await answerFields({ ...request(reply), tool_name: 'mcp__gmail__reply' }, reply, {
      decision: 'allow',
      subject: 'Re: hi',
    }).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(HttpError)
  })

  it('sends an edit that hides characters only from its card', async () => {
    const hidden = { decision: 'allow' as const, text: 'Hi Ada,\u200b see you' }
    expect(await refusal(hidden)).toMatch(/needs a careful read/)
    expect(await answer({ ...hidden, careful: true })).toMatchObject({ body: hidden.text })
  })

  it('marks formatting an edit would simplify', () => {
    const rich = { ...ORIGINAL, htmlBody: '<p>Hi <b>Ada</b>,<br>see you</p>' }
    expect(request(rich).plain?.edit).toMatchObject({ html: 'htmlBody', simplifies: true })
    expect(request().plain?.edit).toMatchObject({ html: 'htmlBody', simplifies: false })
  })
})
