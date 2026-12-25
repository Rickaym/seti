import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import type { MessageRow } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { groupRetries } from '@/lib/retry-groups'
import { indexTranscript, rendersContent, rowResults, turnReplies } from '@/lib/transcript'

let nextId = 0

const sdkRow = (type: string, payload: Record<string, unknown>): MessageRow => {
  nextId += 1
  const message = { type, session_id: 's', uuid: String(nextId), ...payload }
  return {
    id: nextId,
    task_id: 't',
    outward: [],
    created_at: '2026-10-02T10:00:00.000Z',
    kind: 'sdk',
    payload: message as unknown as SDKMessage,
  }
}

const system = (payload: Record<string, unknown>) => sdkRow('system', payload)

const result = (payload: Record<string, unknown>) =>
  sdkRow('result', { subtype: 'success', is_error: false, result: '', duration_ms: 0, ...payload })

const prompt = (payload: Record<string, unknown>): MessageRow => {
  nextId += 1
  return {
    id: nextId,
    task_id: 't',
    outward: [],
    created_at: '2026-10-02T10:00:00.000Z',
    kind: 'prompt',
    payload: { text: 'hi', ...payload },
  }
}

const failed = () => result({ subtype: 'error_during_execution', is_error: true })

const said = (content: Record<string, unknown>[], parent: string | null = null) =>
  sdkRow('assistant', { message: { role: 'assistant', content }, parent_tool_use_id: parent })

const text = (value: string) => ({ type: 'text', text: value })
const call = (id: string) => ({ type: 'tool_use', id, name: 'Bash', input: {} })

describe('turnReplies', () => {
  it('keeps the text after the last tool call, joining blocks that follow it', () => {
    const end = result({})
    const rows = [
      prompt({}),
      said([text('Let me look.'), call('a')]),
      said([text('Found it.')]),
      said([text('Agent aside')], 'a'),
      said([text(' '), text('Second part.')]),
      end,
    ]
    expect(turnReplies(rows).get(end.id)).toBe('Found it.\n\nSecond part.')
  })

  it('gives no reply to a turn that ended on a tool call or a prompt that started a new turn', () => {
    const stopped = failed()
    const done = result({})
    const rows = [prompt({}), said([text('Checking.'), call('b')]), stopped, said([text('Old')]), prompt({}), done]
    expect(turnReplies(rows).size).toBe(0)
  })

  it('skips a malformed row and keeps the reply around it', () => {
    const end = result({})
    const broken = (content: unknown) => sdkRow('assistant', { message: { content }, parent_tool_use_id: null })
    const rows = [prompt({}), said([text('Done.')]), broken(7), broken([{ type: 'text', text: 42 }, null]), end]
    expect(turnReplies(rows).get(end.id)).toBe('Done.')
  })
})

describe('indexTranscript background', () => {
  it('follows each background process from start to its last reported status', () => {
    const rows = [
      system({ subtype: 'task_started', task_id: 'b1', tool_use_id: 'mon', description: 'watch' }),
      system({ subtype: 'task_started', task_id: 'b2', tool_use_id: 'shell', description: 'serve' }),
      system({ subtype: 'task_started', task_id: 'b3', tool_use_id: 'build', description: 'build' }),
      system({ subtype: 'task_updated', task_id: 'b2', patch: { status: 'killed' } }),
      system({ subtype: 'task_updated', task_id: 'b1', patch: { is_backgrounded: true } }),
      system({ subtype: 'task_notification', task_id: 'b3', tool_use_id: 'build', status: 'failed', summary: '' }),
    ]
    expect(Object.fromEntries(indexTranscript(rows).background)).toEqual({
      mon: 'running',
      shell: 'killed',
      build: 'failed',
    })
  })
})

describe('rendersContent results', () => {
  it('leaves out a notification turn that took no step, and keeps every other result', () => {
    const notice = { kind: 'task-notification' }
    expect(rendersContent(result({ num_turns: 0, origin: notice }))).toBe(false)
    expect(rendersContent(result({ num_turns: 2, origin: notice }))).toBe(true)
    expect(rendersContent(result({ num_turns: 0, origin: notice, is_error: true, result: 'boom' }))).toBe(true)
    expect(rendersContent(result({ num_turns: 0 }))).toBe(true)
  })
})

describe('the results of calls a stop ended', () => {
  it('reads a cancelled end as stopped rather than failed', () => {
    nextId += 1
    const row = {
      id: nextId,
      task_id: 't',
      outward: [],
      created_at: '2026-10-02T10:00:00.000Z',
      kind: 'events' as const,
      payload: [
        { v: 1, thread: '', type: 'tool.ended', callId: 'a', status: 'cancelled', result: { text: '', images: 0 } },
        { v: 1, thread: '', type: 'tool.ended', callId: 'b', status: 'error', result: { text: 'no', images: 0 } },
      ] as const,
    }
    expect(rowResults(row).map((ref) => ({ callId: ref.callId, failed: ref.failed, stopped: ref.stopped }))).toEqual([
      { callId: 'a', failed: false, stopped: true },
      { callId: 'b', failed: true, stopped: undefined },
    ])
  })
})

describe('the MCP servers of a session start', () => {
  const events = (payload: unknown[]) => {
    nextId += 1
    return {
      id: nextId,
      task_id: 't',
      outward: [],
      created_at: '2026-10-02T10:00:00.000Z',
      kind: 'events',
      payload,
    } as unknown as MessageRow
  }
  const start = (sessionId: string) =>
    events([{ v: 1, thread: '', type: 'session.started', sessionId, model: 'm', mode: null, servers: [] }])
  const status = (name: string, state: string) =>
    events([{ v: 1, thread: '', type: 'server.status', name, status: state }])

  it('count the servers a runtime reports after it started, as they now stand', () => {
    const first = start('s1')
    const index = indexTranscript([
      first,
      status('seti', 'pending'),
      status('gmail', 'pending'),
      status('seti', 'connected'),
      status('app', 'failed'),
    ])
    expect(index.servers.get(first.id)).toEqual([
      { name: 'gmail', status: 'pending' },
      { name: 'seti', status: 'connected' },
      { name: 'app', status: 'failed' },
    ])
  })

  it('belong to the session they followed, and a resumed start of it keeps them', () => {
    const first = start('s1')
    const again = start('s1')
    const second = start('s2')
    const index = indexTranscript([first, status('seti', 'connected'), again, status('gmail', 'connected'), second])
    expect(index.servers.get(first.id)?.map((server) => server.name)).toEqual(['seti', 'gmail'])
    expect(index.servers.get(second.id)).toEqual([])
    expect(index.hiddenInits.has(again.id)).toBe(true)
  })
})

describe('repeated failed turns', () => {
  const error = 'Failed to authenticate. API Error: 401 OAuth access token has expired. Re-authenticate to continue.'
  const failedEnd = (raw = error) => result({ is_error: true, result: raw, num_turns: 1 })
  const retry = () => [
    prompt({ retry: true }),
    system({ subtype: 'init', model: 'opus', mcp_servers: [] }),
    system({ subtype: 'api_retry', error: 'authentication_failed', error_status: 401 }),
    said([text(error)]),
    failedEnd(),
  ]
  const grouped = (rows: MessageRow[], barrier?: (id: number) => boolean) =>
    groupRetries(
      rows.map((row) => ({ type: 'row', row })),
      indexTranscript(rows).hiddenInits,
      barrier,
    )
  it('keeps the first failure visible and preserves every retry row behind one count', () => {
    const [original, ...first] = retry()
    const attempts = [...retry(), ...retry()]
    const rows = [prompt({}), ...first, ...attempts]
    const views = grouped(rows)
    expect(original?.kind).toBe('prompt')
    expect(views).toHaveLength(first.length + 2)
    expect(views.at(-1)).toEqual({ type: 'retries', count: 2, rows: attempts, last: attempts.at(-1)?.created_at })
  })
  it('leaves new prompts, other errors, work, interrupted retries and successful turns visible', () => {
    for (const rows of [
      [prompt({}), failedEnd()],
      [prompt({ retry: true }), failedEnd('401 A different error')],
      [prompt({ retry: true }), said([call('work')]), failedEnd()],
      [prompt({ retry: true }), said([text('Progress')]), failedEnd()],
      [prompt({ retry: true, inputs: 1 }), failedEnd()],
      [prompt({ retry: true }), result({})],
      [prompt({ retry: true }), said([text(error)])],
    ]) {
      expect(grouped([failedEnd(), ...rows])).toHaveLength(rows.length + 1)
    }
  })
  it('leaves unknown errors and inline annotations in place', () => {
    const again = prompt({ retry: true })
    expect(grouped([failedEnd('odd'), again, failedEnd('odd')])).toHaveLength(3)
    expect(grouped([failedEnd(), again, failedEnd()], (id) => id === again.id)).toHaveLength(3)
  })
})
