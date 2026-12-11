import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import { turnEdits, type RuntimeEvent, type WireRow } from '@seti/shared'
import { describe, expect, it } from 'vitest'

let nextId = 0

const base = () => {
  nextId += 1
  return { id: nextId, task_id: 't', outward: [], created_at: '2026-12-11T10:00:00.000Z' }
}

const sdk = (type: string, payload: Record<string, unknown>): WireRow => ({
  ...base(),
  kind: 'sdk',
  payload: { type, session_id: 's', uuid: String(nextId + 1), ...payload } as unknown as SDKMessage,
})

const events = (payload: RuntimeEvent[]): WireRow => ({ ...base(), kind: 'events', payload })

const toolUse = (id: string, name: string, input: Record<string, unknown>, parent: string | null = null) =>
  sdk('assistant', {
    message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input }] },
    parent_tool_use_id: parent,
  })

const done = (id: string, report: unknown, options: { parent?: string; error?: boolean } = {}) =>
  sdk('user', {
    parent_tool_use_id: options.parent ?? null,
    message: {
      role: 'user',
      content: [{ type: 'tool_result', tool_use_id: id, content: 'ok', is_error: options.error === true }],
    },
    ...(report === undefined ? {} : { tool_use_result: report }),
  })

const end = () => sdk('result', { subtype: 'success', is_error: false, result: '', duration_ms: 0, num_turns: 3 })

const prompt = (): WireRow => ({ ...base(), kind: 'prompt', payload: { text: 'go' } })

const hunk = (lines: string[]) => ({ oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines })

/** An Edit call and its result, with the patch Claude Code reports. */
const edit = (id: string, path: string, lines: string[], parent: string | null = null): WireRow[] => [
  toolUse(id, 'Edit', { file_path: path, old_string: 'a', new_string: 'b' }, parent),
  done(id, { filePath: path, structuredPatch: [hunk(lines)] }, parent === null ? {} : { parent }),
]

const A = '/work/api/src/a.ts'
const B = '/work/api/src/b.ts'

describe('turnEdits', () => {
  it('sums several edits to one file and counts a created file once', () => {
    const last = end()
    const rows = [
      prompt(),
      ...edit('e1', A, [' keep', '-old', '+new', '+more']),
      ...edit('e2', A, ['-gone', '-gone too', '+one']),
      toolUse('w1', 'Write', { file_path: B, content: 'x\ny\nz\n' }),
      done('w1', { type: 'create', filePath: B, content: 'x\ny\nz\n', structuredPatch: [] }),
      last,
    ]
    expect(turnEdits(rows, true).get(last.id)).toEqual({
      files: [
        { path: A, status: 'edited', added: 3, removed: 3 },
        { path: B, status: 'created', added: 3, removed: 0 },
      ],
      added: 6,
      removed: 3,
    })
  })

  it("reads the browser's copy of a report: changed-line marks, and a created file's input", () => {
    const last = end()
    const rows = [
      prompt(),
      toolUse('e1', 'Edit', { file_path: A, old_string: 'a', new_string: 'b', replace_all: true }),
      done('e1', { type: 'update', filePath: A, structuredPatch: [{ lines: ['-', '-', '+', '+'] }] }),
      toolUse('w1', 'Write', { file_path: B, content: 'one\ntwo' }),
      done('w1', { type: 'create', filePath: B, structuredPatch: [] }),
      last,
    ]
    expect(turnEdits(rows, true).get(last.id)?.files).toEqual([
      { path: A, status: 'edited', added: 2, removed: 2 },
      { path: B, status: 'created', added: 2, removed: 0 },
    ])
  })

  it('reads a runtime patch for a deleted file and an update', () => {
    const last = events([
      { v: 1, thread: '', type: 'turn.ended', turnId: 't1', status: 'ok', result: '', cause: 'input', answered: [] },
    ])
    const call = {
      callId: 'p1',
      kind: 'edit' as const,
      name: 'Edit',
      input: {},
      edit: {
        changes: [
          { path: A, op: 'delete' as const, diff: 'one\ntwo\n' },
          { path: B, op: 'update' as const, diff: '--- a\n+++ b\n@@ -1 +1 @@\n-x\n+y\n+z' },
        ],
      },
    }
    const rows = [
      events([{ v: 1, thread: '', type: 'tool.started', call }]),
      events([{ v: 1, thread: '', type: 'tool.ended', callId: 'p1', status: 'ok', result: { text: '', images: 0 } }]),
      last,
    ]
    expect(turnEdits(rows, true).get(last.id)?.files).toEqual([
      { path: A, status: 'deleted', added: 0, removed: 2 },
      { path: B, status: 'edited', added: 2, removed: 1 },
    ])
  })

  it('gives a turn without a finished edit no summary', () => {
    const reading = end()
    const failing = end()
    const rows = [
      prompt(),
      toolUse('r1', 'Read', { file_path: A }),
      done('r1', undefined),
      reading,
      prompt(),
      toolUse('e1', 'Edit', { file_path: A, old_string: 'a', new_string: 'b' }),
      done('e1', undefined, { error: true }),
      failing,
    ]
    const turns = turnEdits(rows, true)
    expect(turns.has(reading.id)).toBe(false)
    expect(turns.has(failing.id)).toBe(false)
  })

  it("counts a subagent's edits in the turn that ran it", () => {
    const last = end()
    const rows = [
      prompt(),
      toolUse('agent', 'Agent', { description: 'Fix it', prompt: 'Fix it' }),
      ...edit('sub', B, ['-a', '+b'], 'agent'),
      done('agent', undefined),
      last,
    ]
    expect(turnEdits(rows, true).get(last.id)?.files).toEqual([{ path: B, status: 'edited', added: 1, removed: 1 }])
  })

  it('reads an older Edit without a report from its text, and leaves a bare Write uncounted', () => {
    const last = end()
    const rows = [
      prompt(),
      toolUse('e1', 'Edit', { file_path: A, old_string: 'one\ntwo', new_string: 'one\n2\n3' }),
      done('e1', undefined),
      toolUse('w1', 'Write', { file_path: B, content: 'all new' }),
      done('w1', undefined),
      last,
    ]
    expect(turnEdits(rows, true).get(last.id)).toEqual({
      files: [
        { path: A, status: 'edited', added: 2, removed: 1 },
        { path: B, status: 'edited', added: null, removed: null },
      ],
      added: null,
      removed: null,
    })
  })

  it('leaves a turn whose start is not loaded without a summary', () => {
    const first = end()
    const second = end()
    const rows = [...edit('e1', A, ['+a']), first, prompt(), ...edit('e2', A, ['+b']), second]
    const turns = turnEdits(rows, false)
    expect(turns.has(first.id)).toBe(false)
    expect(turns.get(second.id)?.added).toBe(1)
    expect(turnEdits(rows.slice(3), false).get(second.id)?.added).toBe(1)
  })
})
