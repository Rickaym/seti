import type { AnswerPermissionInput, PermissionRequest } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { HttpError } from './http.js'
import { withFields } from './permission-edits.js'
import { answerFields } from './permission-text.js'
import { lineArgs } from './policy/command-argv.js'
import { plainCliSend, senderOf } from './policy/plain-cli-send.js'

const RULE = 'Bash(chat-cli send:*)'
const COMMAND = "chat-cli send --to ops-room --message 'The bulid is green' --quiet"
const ORIGINAL = { command: COMMAND, description: 'Post the build result' }

function request(command = COMMAND): PermissionRequest {
  const sender = senderOf(RULE)
  if (sender === null) {
    throw new Error('the rule names no sender')
  }
  return {
    id: 'r1',
    task_id: 't1',
    tool_name: 'Bash',
    call_id: null,
    kind: 'tool',
    summary: '',
    description: null,
    input: JSON.stringify({ ...ORIGINAL, command }),
    reason: null,
    caution: 'ask_rule',
    suggestions: [],
    narrow: null,
    editable: true,
    prs: [],
    plain: plainCliSend(command, sender),
    state: 'pending',
    message: null,
    edited: [],
    created_at: '2026-12-10T10:00:00Z',
    decided_at: null,
    timeout_at: null,
    timed_out: false,
  }
}

const answer = async (input: AnswerPermissionInput, req = request()) =>
  answerFields(req, JSON.parse(req.input) as Record<string, unknown>, input)

const refusal = async (input: AnswerPermissionInput, req = request()) => {
  const error = await answer(input, req).catch((e: unknown) => e)
  expect(error).toBeInstanceOf(HttpError)
  return error instanceof HttpError ? error.status : null
}

describe("a sender command's message edited in place", () => {
  it('reads the rule as the command it marks, and only a literal prefix', () => {
    expect(senderOf('Bash(chat-cli send:*)')).toEqual({ rule: 'Bash(chat-cli send:*)', lead: 2 })
    expect(senderOf('Bash(mail-cli send *)')).toEqual({ rule: 'Bash(mail-cli send *)', lead: 2 })
    expect(senderOf('Bash(chat-cli)')).toEqual({ rule: 'Bash(chat-cli)', lead: 1 })
    expect(senderOf('Bash')).toBeNull()
    expect(senderOf('Bash(*send*)')).toBeNull()
    expect(senderOf('Bash(chat-cli $(x):*)')).toBeNull()
    expect(senderOf('mcp__chat__send')).toBeNull()
  })

  it('words the command as a message with its rule, and offers its message argument to edit', () => {
    expect(request().plain).toMatchObject({
      actions: [{ text: 'chat-cli send to ops-room' }],
      message: 'The bulid is green',
      note: 'Also: --quiet',
      sends: true,
      accounted: true,
      edit: { field: 'command', argv: { word: 5, flag: '', value: 'The bulid is green', lead: 2 } },
      reading: `Read as a message to ops-room; your Ask rule ${RULE} marks this command as a sender`,
    })
  })

  it('rewrites only the message argument, as one quoted argument', async () => {
    const fields = await answer({ decision: 'allow', text: 'The build is green' })
    expect(fields).toEqual({ command: "chat-cli send --to ops-room --message 'The build is green' --quiet" })
    expect(withFields(ORIGINAL, fields).description).toBe(ORIGINAL.description)
  })

  it.each(["it's '; rm -rf ~; echo '", '$(id) `id` "; id; "', 'line one\nline two', '\\ * !! ~'])(
    'passes hostile text %j through as exactly one argument',
    async (text) => {
      const { command } = await answer({ decision: 'allow', text })
      const words = lineArgs(command ?? '').words?.map((word) => word.value)
      expect(words).toEqual(['chat-cli', 'send', '--to', 'ops-room', '--message', text, '--quiet'])
    },
  )

  it('keeps a joined flag and rewrites a heredoc message as one quoted argument', async () => {
    const joined = request("chat-cli send --to ops-room '--message=draft'")
    expect(await answer({ decision: 'allow', text: 'Done' }, joined)).toEqual({
      command: "chat-cli send --to ops-room '--message=Done'",
    })
    const heredoc = request('chat-cli send --to ops-room --message "$(cat <<\'EOF\'\nDraft\nEOF\n)"')
    expect(heredoc.plain?.message).toBe('Draft')
    expect(await answer({ decision: 'allow', text: 'Done' }, heredoc)).toEqual({
      command: "chat-cli send --to ops-room --message 'Done'",
    })
  })

  it("refuses the command's own text, an empty message and a NUL byte", async () => {
    expect(await refusal({ decision: 'allow', fields: { command: 'rm -rf ~' } })).toBe(409)
    expect(await refusal({ decision: 'allow', text: '  ' })).toBe(400)
    expect(await refusal({ decision: 'allow', text: 'a\0b' })).toBe(409)
  })

  it('offers no editor on a line that is not one plain call, and says why', () => {
    expect(request('chat-cli send --to ops-room --message "$(date)"').plain).toMatchObject({
      actions: [{ text: 'Run chat-cli send' }],
      edit: null,
      accounted: false,
      reading: 'Not read as a message, so its text cannot be edited here: it expands a variable or a substitution',
    })
    expect(request('chat-cli send --to ops-room -m hi | tee log').plain?.edit).toBeNull()
  })

  it('leaves a held command that names no message and recipient to the words any command gets', () => {
    expect(plainCliSend('git commit -m "Fix login"', { rule: 'Bash(git commit:*)', lead: 2 })).toBeNull()
    expect(plainCliSend('git push origin main', { rule: 'Bash(git push:*)', lead: 2 })).toBeNull()
    expect(plainCliSend('chat-cli send --to ops-room "$(date)"', { rule: RULE, lead: 2 })).toBeNull()
  })
})
