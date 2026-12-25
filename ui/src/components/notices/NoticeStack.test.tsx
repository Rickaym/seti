import {
  NO_REQUESTS,
  type DigestedRequest,
  type PendingRequests,
  type PermissionRequest,
  type TaskListEntry,
} from '@seti/shared'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NoticeStackView } from '@/components/notices/NoticeStack'
import { TooltipProvider } from '@/components/ui/tooltip'
import { toast } from '@/lib/toast'

const state = vi.hoisted(() => {
  const held: { pending: unknown; tasks: unknown[]; open: string | null } = { pending: null, tasks: [], open: null }
  return held
})

vi.mock('@/hooks/useRequests', () => ({
  useRequests: () => ({ requests: state.pending, loaded: true }),
  refreshRequests: () => undefined,
}))
vi.mock('@/lib/route', () => ({ navigate: () => undefined }))
vi.mock('@/hooks/useTasks', () => ({ useTasks: () => ({ tasks: state.tasks }), refreshTasks: () => undefined }))
vi.mock('@/hooks/useNotifyScope', () => ({
  useNotifyScope: () => ({ ready: true, hears: (id: string | null) => id === null || id === state.open }),
}))
vi.mock('@/hooks/useShownAgents', () => ({ useShownAgents: () => [] }))
vi.mock('@/hooks/useNeedsYou', () => ({
  useNeedsYou: () => ({ titles: [], everywhere: 0, inRequests: true, open: () => undefined }),
}))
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
  narrow: null,
  editable: false,
  prs: [],
  plain: null,
  state: 'pending',
  message: null,
  edited: [],
  created_at: `2026-11-30T10:0${String(n)}:00.000Z`,
  decided_at: null,
  timeout_at: null,
  timed_out: false,
  ...over,
})

const agent = (id: string, workspace = 'w1') => ({ id, title: id, workspace_id: workspace }) as unknown as TaskListEntry

function render(): string {
  return renderToStaticMarkup(
    <TooltipProvider>
      <NoticeStackView route={{ section: 'home', id: null, sub: null, detail: null }} anchor={null} />
    </TooltipProvider>,
  )
}

function show(permissions: DigestedRequest<PermissionRequest>[], workspaceOf = (_task: string) => 'w1'): string {
  const pending: PendingRequests = { ...NO_REQUESTS, permissions }
  state.pending = pending
  state.tasks = permissions.map((request) => agent(request.task_id, workspaceOf(request.task_id)))
  return render()
}

beforeEach(() => {
  state.pending = NO_REQUESTS
  state.tasks = []
  state.open = 'w1'
  toast.dismiss()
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

describe('the one notification stack', () => {
  it('keeps three pending decisions visible ahead of newer completions for the same agent', () => {
    toast('Finished work', { taskId: 't1', workspaceId: 'w1', at: '2026-12-01T10:01:00.000Z' })
    const html = show([1, 2, 3].map((n) => call(n, { task_id: 't1' })))
    expect(html).not.toContain('Finished work')
    expect(html).toContain('make step-1')
    expect(html).toContain('make step-2')
    expect(html).toContain('make step-3')
  })

  it('shows only the open workspace requests and notices, and what belongs to none', () => {
    const html = show([call(1), call(2)], (task) => (task === 't2' ? 'w2' : 'w1'))
    expect(html).toContain('make step-1')
    expect(html).not.toContain('make step-2')
    toast.error('Agent 3 failed', { taskId: 't3', workspaceId: 'w2' })
    toast.error('Could not save', { description: 'Disk full' })
    const after = render()
    expect(after).not.toContain('Agent 3 failed')
    expect(after).toContain('Could not save')
    state.open = 'w2'
    const switched = render()
    expect(switched).toContain('make step-2')
    expect(switched).toContain('Agent 3 failed')
  })

  it('renders a failure in the same frame as a request, named as a failure', () => {
    toast.error('Could not save', { description: 'Disk full' })
    const html = render()
    expect(html).toContain('data-notice-tone="failure"')
    expect(html).toContain('Failed')
    expect(html).toContain('aria-label="Dismiss"')
    expect(html).toContain('Disk full')
  })
})
