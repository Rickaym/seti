import type { FrictionFields, ToolKind } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { detectFriction } from './detect.js'
import { callShape } from './fields.js'
import type { Occurrence } from './permissions.js'
import type { FrictionRecord } from './records.js'
import { FRICTION } from './thresholds.js'

let ref = 0
let minute = 0

const base = () => {
  ref += 1
  minute += 1
  return { ref, at: new Date(Date.UTC(2026, 11, 14, 9, minute)).toISOString() }
}

interface CallOptions {
  kind?: ToolKind
  prefix?: string
  thread?: string
  polling?: boolean
}

function call(id: string, tool: string, input: unknown, options: CallOptions = {}): FrictionRecord {
  return {
    ...base(),
    type: 'call',
    thread: options.thread ?? '',
    callId: id,
    tool,
    kind: options.kind ?? 'mcp',
    shape: callShape(input),
    prefix: options.prefix ?? null,
    polling: options.polling ?? false,
    toolSearch: false,
    askKey: `permission:${id}`,
    signIn: false,
  }
}

const end = (id: string, status: 'ok' | 'error' | 'denied', fields: FrictionFields = {}): FrictionRecord => ({
  ...base(),
  type: 'end',
  thread: '',
  callId: id,
  status,
  fields,
})

const turnEnd = (status: 'ok' | 'error' | 'interrupted' = 'ok', fields: FrictionFields = {}): FrictionRecord => ({
  ...base(),
  type: 'turn_end',
  thread: '',
  status,
  fields,
  ms: 90_000,
})

const prompt = (text: string, extra: { interrupted?: boolean; owner?: boolean; retry?: boolean } = {}) => ({
  ...base(),
  type: 'prompt' as const,
  owner: extra.owner ?? true,
  interrupted: extra.interrupted ?? false,
  retry: extra.retry ?? false,
  hash: text,
  words: text.split(' ').length,
})

const kinds = (found: readonly Occurrence[]) => found.map((one) => one.kind)

describe('the friction detectors', () => {
  it('finds a call fixed on retry, with the argument names that changed and the error fields', () => {
    const fields = { code: 'too_big', path: 'paths', limit: 10 }
    const found = detectFriction([
      call('a', 'mcp__seti__send_file', { paths: ['x'], note: 'n' }),
      end('a', 'error', fields),
      call('b', 'mcp__seti__send_file', { paths: ['y'], caption: 'c' }),
      end('b', 'ok'),
    ])
    expect(found).toEqual([
      expect.objectContaining({
        kind: 'bad_args',
        tool: 'mcp__seti__send_file',
        fields: { ...fields, changed: ['caption', 'note', 'paths'] },
        calls: 1,
        seconds: 120,
      }),
    ])
  })

  it('counts the same failing call again, but not after an edit or a different command', () => {
    const fail = { http: 404 }
    const found = detectFriction([
      call('a', 'mcp__api__read', { id: 1 }),
      end('a', 'error', fail),
      call('b', 'mcp__api__read', { id: 1 }),
      end('b', 'error', fail),
      call('e', 'Edit', { file_path: '/x' }, { kind: 'edit' }),
      end('e', 'ok'),
      call('c', 'mcp__api__read', { id: 1 }),
      end('c', 'error', fail),
    ])
    expect(kinds(found)).toEqual(['repeat_failure'])
    expect(found[0]).toMatchObject({ tool: 'mcp__api__read', fields: fail })
  })

  it('leaves a shell command that fails then another that works alone', () => {
    const found = detectFriction([
      call('a', 'Bash', { command: 'grep a' }, { kind: 'shell', prefix: 'grep' }),
      end('a', 'error', { exit: 1 }),
      call('b', 'Bash', { command: 'grep b' }, { kind: 'shell', prefix: 'grep' }),
      end('b', 'ok'),
    ])
    expect(found).toEqual([])
  })

  it('names classifier and other denials by tool and command words, once per call', () => {
    const found = detectFriction([
      call('a', 'Bash', {}, { kind: 'shell', prefix: 'rm' }),
      { ...base(), type: 'policy', callId: 'a', tool: 'Bash', classifier: false },
      end('a', 'denied'),
      call('b', 'Bash', {}, { kind: 'shell', prefix: 'git push' }),
      { ...base(), type: 'policy', callId: 'b', tool: 'Bash', classifier: true },
    ])
    expect(found.map(({ kind, fields }) => [kind, fields])).toEqual([
      ['denied', { prefix: 'rm' }],
      ['classifier', { prefix: 'git push' }],
    ])
  })

  it('finds loops, long reading runs, turn errors and interruptions at the turn end', () => {
    const reads = Array.from({ length: FRICTION.searchRun }, (_, i) => [
      call(`r${String(i)}`, 'Read', { file_path: `/f${String(i)}` }, { kind: 'read' }),
      end(`r${String(i)}`, 'ok'),
    ]).flat()
    const loop = Array.from({ length: FRICTION.loopRepeats }, (_, i) => call(`l${String(i)}`, 'mcp__x__poll', { q: 1 }))
    const polls = Array.from({ length: 5 }, (_, i) =>
      call(`p${String(i)}`, 'BashOutput', { id: 1 }, { kind: 'shell', polling: true }),
    )
    const found = detectFriction([
      ...reads,
      call('w', 'Edit', {}, { kind: 'edit' }),
      ...loop,
      ...polls,
      turnEnd('error', { ending: 'error', http: 529 }),
      turnEnd('interrupted'),
    ])
    expect(kinds(found)).toEqual(['search_run', 'loop', 'turn_error', 'interrupted'])
    expect(found.find((one) => one.kind === 'search_run')).toMatchObject({ calls: FRICTION.searchRun })
    expect(found.find((one) => one.kind === 'loop')).toMatchObject({ tool: 'mcp__x__poll', calls: 3 })
    expect(found.find((one) => one.kind === 'turn_error')).toMatchObject({ fields: { http: 529 }, seconds: 90 })
  })

  it('counts only owner corrections: an interrupting message, or the same one sent again soon', () => {
    const found = detectFriction([
      prompt('yes'),
      prompt('yes'),
      prompt('fix the build on main'),
      prompt('fix the build on main'),
      prompt('fix the build on main', { retry: true }),
      prompt('stop, use main', { interrupted: true }),
      prompt('from the ea', { owner: false, interrupted: true }),
    ])
    expect(found.map((one) => one.fields.signal)).toEqual(['restated', 'interrupt'])
  })

  it('records refusals, restarts and limit waits with their kind and the time waited', () => {
    const found = detectFriction([
      turnEnd(),
      { ...base(), type: 'host', host: 'pypi.org', port: 443, count: 7 },
      { ...base(), type: 'resumed' },
      { ...base(), type: 'audit', kind: 'write_held', host: 'api.github.com', limitKind: null },
      { ...base(), type: 'audit', kind: 'limit', host: null, limitKind: 'plan' },
    ])
    expect(found.map(({ kind, fields, count }) => [kind, fields, count])).toEqual([
      ['refusal', { refusal: 'host', host: 'pypi.org', port: 443 }, 7],
      ['restart', {}, 1],
      ['refusal', { refusal: 'write_held', host: 'api.github.com' }, 1],
      ['limit_wait', { limit_kind: 'plan' }, 1],
    ])
    expect(found.at(-1)?.seconds).toBe(240)
  })

  it('records requests by outcome and wait, and what followed a timeout', () => {
    const request = (prefix: string, outcome: 'approved' | 'timed_out', waited: number): FrictionRecord => {
      const at = base()
      return {
        ...at,
        type: 'request',
        callId: null,
        tool: 'Bash',
        prefix,
        outcome,
        decidedAt: new Date(Date.parse(at.at) + waited * 1000).toISOString(),
      }
    }
    const found = detectFriction([
      request('gh pr merge', 'approved', 40),
      request('gh pr merge', 'timed_out', 30),
      request('gh pr merge', 'timed_out', 180),
      request('npm publish', 'timed_out', 60),
      turnEnd(),
    ])
    expect(found.map(({ fields, seconds }) => [fields, seconds])).toEqual([
      [{ prefix: 'gh pr merge', outcome: 'approved' }, 40],
      [{ prefix: 'gh pr merge', outcome: 'timed_out', then: 'asked_again' }, 30],
      [{ prefix: 'gh pr merge', outcome: 'timed_out', then: 'carried_on' }, 180],
      [{ prefix: 'npm publish', outcome: 'timed_out', then: 'turn_ended' }, 60],
    ])
  })
})
