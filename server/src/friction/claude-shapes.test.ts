import { frictionLabel, type MessageBody } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { fakeResult } from '../fake-sdk.js'
import { callHash } from '../permission-grants.js'
import type { AwayDenial, FrictionMessageRow, FrictionRequestRow } from '../store/friction.js'
import { assistant, toolResult, toolUse } from '../subtask-fixtures.js'
import { detectFriction } from './detect.js'
import type { CallShape } from './fields.js'
import { mergeRecords, messageRecords, requestRecords } from './records.js'

let id = 0
let second = 0

const at = () => {
  second += 20
  return new Date(Date.UTC(2026, 11, 14, 9, 0, second)).toISOString()
}

const row = (body: MessageBody): FrictionMessageRow => ({
  id: ++id,
  kind: body.kind,
  payload: JSON.stringify(body.payload),
  created_at: at(),
  runtime: 'claude',
})

/** A call and its result as Claude Code streams them; a denial comes back as an error result. */
const called = (
  callId: string,
  tool: string,
  input: Record<string, unknown>,
  result: { text: string; isError?: boolean },
) => [
  row(assistant([toolUse(callId, tool, input)])),
  row(toolResult(callId, result.text, { isError: result.isError === true })),
]

const userText = (text: string): MessageBody => ({
  kind: 'sdk',
  payload: { type: 'user', parent_tool_use_id: null, message: { role: 'user', content: [{ type: 'text', text }] } },
})

const prompt = (text: string, extra: Record<string, unknown> = {}) =>
  row({ kind: 'prompt', payload: { text, ...extra } })

const turnEnd = (isError = false) => row({ kind: 'sdk', payload: fakeResult(isError) } as MessageBody)

const request = (
  callId: string,
  tool: string,
  input: Record<string, unknown>,
  outcome: { state: string; timed_out?: boolean },
): FrictionRequestRow => {
  const created = at()
  return {
    call_id: callId,
    tool_name: tool,
    input: JSON.stringify(input),
    state: outcome.state,
    timed_out: outcome.timed_out ?? false,
    created_at: created,
    decided_at: created,
  }
}

function detect(rows: readonly FrictionMessageRow[], requests: readonly FrictionRequestRow[] = []) {
  const records = messageRecords(rows, new Map<string, CallShape>())
  return detectFriction(mergeRecords(records, requestRecords(requests)))
}

const kinds = (rows: readonly FrictionMessageRow[], requests: readonly FrictionRequestRow[] = []) =>
  detect(rows, requests).map((one) => [one.kind, one.fields])

describe('friction on transcripts shaped as Claude Code writes them', () => {
  it('counts a denied or timed-out call as its request only, never as a failure or a fix', () => {
    const send = 'mcp__chat__send_message'
    const rows = [
      row(assistant([toolUse('t1', send, { text: 'one' })])),
      row(toolResult('t1', 'Permission request timed out after 10 minutes', { isError: true })),
      row(assistant([toolUse('t2', send, { text: 'two' })])),
      row(toolResult('t2', 'sent')),
      row(assistant([toolUse('b1', 'Bash', { command: 'git push --force' })])),
      row(toolResult('b1', 'The user denied this', { isError: true })),
      row(assistant([toolUse('b2', 'Bash', { command: 'git push --force' })])),
      row(toolResult('b2', 'The user denied this', { isError: true })),
      turnEnd(),
    ]
    const requests = [
      request('t1', send, { text: 'one' }, { state: 'denied', timed_out: true }),
      request('t2', send, { text: 'two' }, { state: 'allowed' }),
      request('b1', 'Bash', { command: 'git push --force' }, { state: 'denied' }),
      request('b2', 'Bash', { command: 'git push --force' }, { state: 'denied' }),
    ]
    expect(kinds(rows, requests).map(([kind]) => kind)).toEqual([
      'permission',
      'permission',
      'permission',
      'permission',
    ])
  })

  it('counts a Stop once as an interruption, and an interrupting message once as a correction', () => {
    const stopped = [
      prompt('look into the flaky test'),
      ...called('r1', 'Read', { file_path: '/repo/a.ts' }, { text: 'text' }),
      row(userText('[Request interrupted by user]')),
      turnEnd(true),
      prompt('carry on with the rest of it'),
      turnEnd(),
    ]
    expect(kinds(stopped)).toEqual([['interrupted', {}]])
    const redirected = [
      prompt('look into the flaky test'),
      row(userText('[Request interrupted by user for tool use]')),
      turnEnd(true),
      prompt('no, use the main branch instead', { interrupted: true }),
      turnEnd(),
    ]
    expect(kinds(redirected)).toEqual([['correction', { signal: 'interrupt' }]])
    expect(kinds([prompt('do it'), turnEnd(true)])).toEqual([['turn_error', { ending: 'error' }]])
  })

  it('finds no loop in reads between edits or in CI polling, and finds one in the same read thrice', () => {
    const read = (callId: string) => called(callId, 'Read', { file_path: '/repo/a.ts' }, { text: 'text' })
    const edit = (callId: string) =>
      called(callId, 'Edit', { file_path: '/repo/a.ts', old_string: 'a', new_string: 'b' }, { text: 'ok' })
    const checks = (callId: string) =>
      called(callId, 'Bash', { command: 'gh pr checks 12 --watch' }, { text: 'pending' })
    expect(kinds([...read('a'), ...edit('b'), ...read('c'), ...edit('d'), ...read('e'), turnEnd()])).toEqual([])
    expect(kinds([...checks('a'), ...checks('b'), ...checks('c'), turnEnd()])).toEqual([])
    expect(kinds([...read('a'), ...read('b'), ...read('c'), turnEnd()])).toEqual([['loop', {}]])
  })

  it('counts arguments fixed only after a validation error and on the next call of the tool', () => {
    const missing = called('a', 'Read', { file_path: '/repo/gone.ts' }, { text: 'ENOENT: no such file', isError: true })
    const other = called('b', 'Read', { file_path: '/repo/there.ts' }, { text: 'text' })
    expect(kinds([...missing, ...other, turnEnd()])).toEqual([])
    const invalid = called(
      'c',
      'Read',
      { path: '/repo/a.ts' },
      { text: 'InputValidationError: Read failed', isError: true },
    )
    const fixed = called('d', 'Read', { file_path: '/repo/a.ts' }, { text: 'text' })
    expect(kinds([...invalid, ...fixed, turnEnd()])).toEqual([
      ['bad_args', { code: 'input_validation', changed: ['file_path', 'path'] }],
    ])
    const gone = called('e', 'Read', { file_path: '/repo/b.ts' }, { text: 'ENOENT: no such file', isError: true })
    expect(kinds([...invalid, ...gone, ...fixed, turnEnd()])).toEqual([])
  })

  it('does not count a short reply sent twice as a correction', () => {
    expect(kinds([prompt('yes'), turnEnd(), prompt('yes'), turnEnd()])).toEqual([])
  })

  it('counts a call Away denied as an away denial, and the same failure after Away as a failure', () => {
    const push = { command: 'git push origin main' }
    const askKey = `permission:${callHash('Bash', push)}`
    const pushes = (a: string, b: string) => [
      ...called(a, 'Bash', push, { text: '[Away] The user is away.', isError: true }),
      ...called(b, 'Bash', push, { text: '[Away] The user is away. Do not ask again.', isError: true }),
      turnEnd(),
    ]
    const during = pushes('a', 'b')
    const away: AwayDenial[] = [{ ask_key: askKey, since: '2026-12-14T08:00:00.000Z', until: null }]
    const found = detectFriction(mergeRecords(messageRecords(during, new Map()), []), away)
    expect(found.map((one) => [one.kind, one.fields])).toEqual([
      ['denied', { prefix: 'git push', reason: 'away' }],
      ['denied', { prefix: 'git push', reason: 'away' }],
    ])
    const [first] = found
    expect(first === undefined ? '' : frictionLabel(first.kind, first.tool, first.fields)).toBe(
      'Bash git push: denied while the user was away',
    )
    const ended: AwayDenial[] = [
      { ask_key: askKey, since: '2026-12-14T08:00:00.000Z', until: '2026-12-14T08:30:00.000Z' },
    ]
    const after = detectFriction(mergeRecords(messageRecords(pushes('c', 'd'), new Map()), []), ended)
    expect(after.map((one) => one.kind)).toEqual(['repeat_failure'])
  })

  it('counts a call of a server that needs a sign-in as an access refusal, never a failure', () => {
    const tool = 'mcp__notes__authenticate'
    const rows = [
      ...called('a', tool, {}, { text: 'The notes MCP server needs a sign-in.', isError: true }),
      ...called('b', tool, {}, { text: 'The notes MCP server needs a sign-in.', isError: true }),
      turnEnd(),
    ]
    const found = detect(rows)
    expect(found.map((one) => [one.kind, one.tool, one.fields])).toEqual([
      ['refusal', tool, { refusal: 'sign_in' }],
      ['refusal', tool, { refusal: 'sign_in' }],
    ])
    const [first] = found
    expect(first === undefined ? '' : frictionLabel(first.kind, first.tool, first.fields)).toBe(
      `Sign-in needed for ${tool}`,
    )
  })

  it('counts a classifier denial once even when its row comes after the error result', () => {
    const denial = (callId: string): MessageBody =>
      ({
        kind: 'sdk',
        payload: {
          type: 'system',
          subtype: 'permission_denied',
          tool_use_id: callId,
          tool_name: 'Bash',
          decision_reason_type: 'classifier',
          message: 'Denied by the classifier',
        },
      }) as MessageBody
    const deny = { command: 'git push --force origin main' }
    const rows = [
      ...called('a', 'Bash', deny, { text: 'Denied by the classifier', isError: true }),
      row(denial('a')),
      ...called('b', 'Bash', deny, { text: 'Denied by the classifier', isError: true }),
      row(denial('b')),
      turnEnd(),
    ]
    expect(kinds(rows)).toEqual([
      ['classifier', { prefix: 'git push' }],
      ['classifier', { prefix: 'git push' }],
    ])
  })
})
