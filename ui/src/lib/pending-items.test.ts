import { permissionRequestSchema } from '@seti/shared'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { readPending } from '@/lib/pending-items'

const valid = {
  id: 'p-ok',
  task_id: 't',
  call_id: 'toolu_1',
  tool_name: 'Bash',
  input: '{}',
  summary: 'gh',
  description: null,
  state: 'pending',
  created_at: '2026-12-01T13:45:39.298Z',
  decided_at: null,
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('pending requests read one by one', () => {
  it('keeps a request it cannot read as its id, skips settled ones and logs each fault once', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const body = [valid, { id: 'p-bad', state: 'pending', tool_name: 7 }, { ...valid, id: 'p-done', state: 'allowed' }]
    const first = readPending('/tasks/t/permission-requests', body, permissionRequestSchema)
    expect(first.read.map((request) => request.id)).toEqual(['p-ok'])
    expect(first.unread).toEqual([{ id: 'p-bad' }])
    readPending('/tasks/t/permission-requests', body, permissionRequestSchema)
    expect(warn.mock.calls.filter(([text]) => String(text).includes('p-bad'))).toHaveLength(1)
  })

  it('reads a body that is not a list as no requests', () => {
    expect(readPending('/tasks/t/permission-requests', null, permissionRequestSchema)).toEqual({ read: [], unread: [] })
  })
})
