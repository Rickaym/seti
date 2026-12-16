import type { RequestPlain } from '@seti/shared'
import { describe, expect, it, vi } from 'vitest'

const apiPost = vi.fn()
vi.mock('@/api', () => ({ apiPost }))
vi.mock('@/hooks/useRequests', () => ({ refreshRequests: vi.fn() }))
vi.mock('@/hooks/useTasks', () => ({ refreshTasks: vi.fn() }))

const HEAD = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678'
const card = (hint?: string) =>
  ({
    actions: [
      { text: 'Merge acme/web#12 by squash', title: null, quoted: false, ...(hint === undefined ? {} : { hint }) },
    ],
  }) as unknown as RequestPlain

describe('answerPermission', () => {
  it('names the head commit the card showed with an allow, and nothing with a deny or another card', async () => {
    const { answerPermission } = await import('./answer')
    const request = { id: 'r1', task_id: 't1', plain: card(HEAD) }
    await answerPermission(request, { decision: 'allow', scope: 'agent' })
    expect(apiPost).toHaveBeenLastCalledWith('/tasks/t1/permission-requests/r1', {
      decision: 'allow',
      scope: 'agent',
      head: HEAD,
    })
    await answerPermission(request, { decision: 'deny' })
    expect(apiPost).toHaveBeenLastCalledWith('/tasks/t1/permission-requests/r1', { decision: 'deny' })
    await answerPermission({ ...request, plain: card('C1') }, { decision: 'allow' })
    expect(apiPost).toHaveBeenLastCalledWith('/tasks/t1/permission-requests/r1', { decision: 'allow' })
  })
})
