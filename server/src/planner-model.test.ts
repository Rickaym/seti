import { describe, expect, it, vi } from 'vitest'
import { planTitle } from './planner.js'
import { askOnce } from './runtimes/claude/probes.js'

vi.mock('./runtimes/claude/probes.js', () => ({
  askOnce: vi.fn(async () => Promise.resolve({ subtype: 'success', result: '{"title":"Fix the login form"}' })),
}))

describe('the planner model', () => {
  it('asks Claude Code for its haiku alias rather than a pinned model id', async () => {
    expect(await planTitle('the login form rejects good passwords')).toBe('Fix the login form')
    expect(vi.mocked(askOnce).mock.calls[0]?.[0]).toMatchObject({ model: 'haiku' })
  })
})
