import {
  NO_REQUESTS,
  type DigestedRequest,
  type PendingRequests,
  type PermissionRequest,
  type TaskListEntry,
} from '@seti/shared'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { RequestNotices } from '@/components/requests/RequestNotices'
import { TooltipProvider } from '@/components/ui/tooltip'

const state = vi.hoisted(() => {
  const held: { pending: unknown; tasks: unknown[] } = { pending: null, tasks: [] }
  return held
})

vi.mock('@/hooks/useRequests', () => ({
  useRequests: () => ({ requests: state.pending, loaded: true }),
  refreshRequests: () => undefined,
}))
vi.mock('@/lib/route', () => ({ navigate: () => undefined }))
vi.mock('@/hooks/useTasks', () => ({ useTasks: () => ({ tasks: state.tasks }), refreshTasks: () => undefined }))
vi.mock('@/hooks/useNotifyScope', () => ({ useNotifyScope: () => ({ ready: true, hears: () => true }) }))
vi.mock('@/hooks/useShownAgents', () => ({ useShownAgents: () => [] }))
vi.mock('@/hooks/useNeedsYou', () => ({ useNeedsYou: () => ({ titles: [], inRequests: true, open: () => undefined }) }))
vi.mock('@/lib/failure-toasts', () => ({ failuresSince: () => '2026-11-30T00:00:00.000Z' }))

const call = (n: number, over: Partial<PermissionRequest> = {}): DigestedRequest<PermissionRequest> => ({
  id: `p${String(n)}`,
  task_id: `t${String(n)}`,
  task_title: `Agent ${String(n)}`,
  digest: 'd',
  tool_name: 'Bash',
  call_id: null,
  kind: 'tool',
  summary: `make step-${String(n)}`,
  description: null,
  input: '{}',
  reason: null,
  caution: null,
  suggestions: [],
  editable: false,
  prs: [],
  state: 'pending',
  message: null,
  edited: [],
  created_at: `2026-11-30T10:0${String(n)}:00.000Z`,
  decided_at: null,
  timeout_at: null,
  timed_out: false,
  ...over,
})

const agent = (id: string) => ({ id, title: id, workspace_id: 'w1' }) as unknown as TaskListEntry

function show(permissions: DigestedRequest<PermissionRequest>[]): string {
  const pending: PendingRequests = { ...NO_REQUESTS, permissions }
  state.pending = pending
  state.tasks = permissions.map((request) => agent(request.task_id))
  return renderToStaticMarkup(
    <TooltipProvider>
      <RequestNotices route={{ section: 'home', id: null, sub: null, detail: null, terminal: null }} narrow={false} />
    </TooltipProvider>,
  )
}

beforeEach(() => {
  state.pending = NO_REQUESTS
  state.tasks = []
})

describe('request notifications', () => {
  it('stack the three newest and count the rest in a +N more button', () => {
    const html = show([1, 2, 3, 4, 5].map((n) => call(n)))
    expect(html.match(/data-notice-key=/g)).toHaveLength(3)
    expect(html).toContain('+2 more')
    expect(html).toContain('make step-5')
    expect(html).toContain('make step-3')
    expect(html).not.toContain('make step-2')
  })

  it('give a light tool call Allow and Deny labelled with its agent, and a serious one Open only', () => {
    const light = show([call(1)])
    expect(light).toContain('aria-label="Allow: Agent 1"')
    expect(light).toContain('aria-label="Deny: Agent 1"')
    expect(light).toContain('aria-label="Open: Agent 1"')

    const serious = show([call(1, { caution: 'outward', reason: 'Push to acme/tool, outside your organisations' })])
    expect(serious).toContain('aria-label="Open: Agent 1"')
    expect(serious).not.toContain('Allow')
    expect(serious).not.toContain('Deny')
    expect(serious).not.toContain('text-destructive')
  })

  it('go when the request is answered elsewhere, as the pending list then leaves it out', () => {
    expect(show([call(1), call(2)])).toContain('make step-1')
    const after = show([call(2)])
    expect(after).not.toContain('make step-1')
    expect(after).toContain('make step-2')
    expect(show([])).not.toContain('data-notice-key=')
  })
})
