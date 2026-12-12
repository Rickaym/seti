import type { ListedChange, PermissionRequest, Question, RequestedChange } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { noticeAsk, quickAnswers, type RequestNotice } from '@/lib/request-weight'

const call = (over: Partial<PermissionRequest> = {}): RequestNotice => ({
  kind: 'permission',
  request: {
    id: 'p1',
    task_id: 't1',
    tool_name: 'Bash',
    call_id: null,
    kind: 'tool',
    summary: 'pnpm test',
    description: null,
    input: '{}',
    reason: 'No rule allows this command',
    caution: null,
    suggestions: ['Bash(pnpm test:*)'],
    narrow: null,
    editable: false,
    prs: [],
    plain: null,
    state: 'pending',
    message: null,
    edited: [],
    created_at: '2026-11-30T10:00:00.000Z',
    decided_at: null,
    timeout_at: null,
    timed_out: false,
    ...over,
  },
})

const question = (over: Partial<Question> = {}): Question => ({
  id: 'q1',
  group_id: 'g1',
  task_id: 't1',
  task_title: 'Pusher',
  subagent_id: null,
  tool_use_id: 'toolu_1',
  position: 0,
  header: 'Push',
  prompt: 'Push the fix?',
  kind: 'yes_no',
  multi: false,
  options: [
    { label: 'Yes', description: null },
    { label: 'No', description: null },
  ],
  secret: null,
  server: null,
  status: 'open',
  answer: null,
  answered_by: null,
  created_at: '2026-11-30T10:00:00.000Z',
  settled_at: null,
  ...over,
})

const asked = (...questions: Question[]): RequestNotice => ({ kind: 'question', questions })

const change = (requested: RequestedChange, existing: ListedChange['existing'] = null): RequestNotice => ({
  kind: 'change',
  request: {
    id: 'c1',
    task_id: 't1',
    task_title: 'Agent',
    change: requested,
    reason: 'Needs it',
    profile_id: 'default',
    state: 'pending',
    flags: [],
    scope: null,
    existing,
    created_at: '2026-11-30T10:00:00.000Z',
    expires_at: '2026-11-30T11:00:00.000Z',
    answered_at: null,
    label: 'Allow host',
    summary: 'api.example.com',
  },
})

const KEY: RequestedChange = { kind: 'api_key', env: 'API_KEY', hosts: ['api.example.com'] }

const options = (count: number) =>
  Array.from({ length: count }, (_, i) => ({ label: `Option ${String(i + 1)}`, description: null }))

describe('quickAnswers', () => {
  it('lets a plain tool call be allowed once, denied, or always allowed where the card offers it', () => {
    expect(quickAnswers(call())).toEqual({ weight: 'light', kind: 'permission', always: true })
    expect(quickAnswers(call({ suggestions: [] }))).toEqual({ weight: 'light', kind: 'permission', always: false })
    expect(quickAnswers(call({ kind: 'repeat', suggestions: [] }))).toEqual({
      weight: 'light',
      kind: 'permission',
      always: true,
    })
  })

  it('sends a push or other outward write the push check found to Open only', () => {
    expect(quickAnswers(call({ caution: 'outward', suggestions: ['PushTo(acme)'] }))).toEqual({ weight: 'serious' })
    expect(quickAnswers(call({ caution: 'outward', suggestions: [] }))).toEqual({ weight: 'serious' })
  })

  it("sends a call a review rule or one of the user's Ask rules holds, or a path outside the agent, to Open only", () => {
    expect(quickAnswers(call({ kind: 'review', tool_name: 'mcp__slack__send_message' }))).toEqual({
      weight: 'serious',
    })
    expect(quickAnswers(call({ caution: 'folder', tool_name: 'Read' }))).toEqual({ weight: 'serious' })
    expect(quickAnswers(call({ caution: 'ask_rule', suggestions: [] }))).toEqual({ weight: 'serious' })
  })

  it('sends plan approvals and permission mode changes to Open only', () => {
    expect(quickAnswers(call({ tool_name: 'ExitPlanMode', suggestions: [] }))).toEqual({ weight: 'serious' })
    expect(quickAnswers(call({ tool_name: 'EnterPlanMode', suggestions: [] }))).toEqual({ weight: 'serious' })
  })

  it('answers a single question with up to three fixed options from its buttons', () => {
    expect(quickAnswers(asked(question()))).toEqual({
      weight: 'light',
      kind: 'question',
      options: ['Yes', 'No'],
      menu: false,
    })
    const three = question({ kind: 'choice', options: options(3) })
    expect(quickAnswers(asked(three))).toEqual({
      weight: 'light',
      kind: 'question',
      options: ['Option 1', 'Option 2', 'Option 3'],
      menu: false,
    })
  })

  it('puts more than three options in a menu and takes free text in a one-line field', () => {
    expect(quickAnswers(asked(question({ kind: 'choice', options: options(4) })))).toEqual({
      weight: 'light',
      kind: 'question',
      options: ['Option 1', 'Option 2', 'Option 3', 'Option 4'],
      menu: true,
    })
    expect(quickAnswers(asked(question({ kind: 'choice', options: [] })))).toEqual({ weight: 'light', kind: 'text' })
  })

  it('sends several picks, several questions and secrets to Open only', () => {
    expect(quickAnswers(asked(question({ kind: 'choice', multi: true, options: options(2) })))).toEqual({
      weight: 'serious',
    })
    expect(quickAnswers(asked(question(), question({ id: 'q2', position: 1 })))).toEqual({ weight: 'serious' })
    const secret = question({ kind: 'secret', options: [], secret: { name: 'KEY', hosts: [], delivery: 'file' } })
    expect(quickAnswers(asked(secret))).toEqual({ weight: 'serious' })
    expect(quickAnswers(asked())).toEqual({ weight: 'serious' })
  })

  it('sends every access change to Open only', () => {
    const changes: RequestedChange[] = [
      { kind: 'allow_host', host: 'api.example.com', port: 443 },
      { kind: 'mcp_server', server: 'linear' },
      KEY,
      { kind: 'command', line: 'restart', description: 'Restarts the agent' },
    ]
    for (const requested of changes) {
      expect(quickAnswers(change(requested))).toEqual({ weight: 'serious' })
    }
    const existing = { name: 'Example', hosts: ['api.example.com'], replaceable: true, others: null }
    expect(quickAnswers(change(KEY, existing))).toEqual({ weight: 'serious' })
    const widen = { ...existing, replaceable: false, others: 2 }
    expect(quickAnswers(change({ ...KEY, hosts: ['gw.example.com'], widen: true }, widen))).toEqual({
      weight: 'serious',
    })
  })
})

describe('noticeAsk', () => {
  it('names each request with the shared ask', () => {
    expect(noticeAsk(call())).toBe('permission')
    expect(noticeAsk(asked(question()))).toBe('question')
    const secret = question({ kind: 'secret', options: [], secret: { name: 'KEY', hosts: [], delivery: 'file' } })
    expect(noticeAsk(asked(secret))).toBe('secret')
    expect(noticeAsk(change({ kind: 'mcp_server', server: 'linear' }))).toBe('change')
    expect(noticeAsk(change(KEY))).toBe('secret')
    const existing = { name: 'Example', hosts: ['api.example.com'], replaceable: false, others: null }
    expect(noticeAsk(change(KEY, existing))).toBe('connection')
    const widen = { ...existing, others: 0 }
    expect(noticeAsk(change({ ...KEY, hosts: ['gw.example.com'], widen: true }, widen))).toBe('send_key')
  })
})

describe('a call Seti says in plain words', () => {
  const merge = (quick: boolean) => ({
    actions: [{ text: 'Merge acme/web#582 by squash', title: 'feat: slot weights', quoted: false }],
    note: quick ? 'CI passing' : 'CI failing',
    warn: !quick,
    quick,
    message: null,
    sends: false,
    others: 0,
    steps: null,
    edit: null,
    email: null,
    accounted: true,
  })

  it('gets Yes and No when quick, even when it writes outside the organisations', () => {
    expect(quickAnswers(call({ plain: merge(true), caution: 'outward' }))).toEqual({
      weight: 'light',
      kind: 'permission',
      always: true,
    })
  })

  it('gets only Open when not quick, as for a merge whose checks fail', () => {
    expect(quickAnswers(call({ plain: merge(false) }))).toEqual({ weight: 'serious' })
  })

  it('gets only Open for a code-host write Seti could not put in plain words', () => {
    expect(quickAnswers(call({ caution: 'write' }))).toEqual({ weight: 'serious' })
  })

  it("takes answers without Always under the user's Ask or review rule only when its words are whole", () => {
    const light = { weight: 'light', kind: 'permission', always: false }
    expect(quickAnswers(call({ plain: merge(true), caution: 'ask_rule', suggestions: ['Bash(gh:*)'] }))).toEqual(light)
    expect(quickAnswers(call({ plain: merge(true), kind: 'review' }))).toEqual(light)
    expect(quickAnswers(call({ plain: merge(false), caution: 'ask_rule' }))).toEqual({ weight: 'serious' })
    expect(quickAnswers(call({ plain: null, caution: 'ask_rule' }))).toEqual({ weight: 'serious' })
  })

  it('gets only Open for a path outside the agent, whatever its words', () => {
    expect(quickAnswers(call({ plain: merge(true), caution: 'folder' }))).toEqual({ weight: 'serious' })
  })
})

describe('a send or read Seti says in plain words', () => {
  const words = (quick: boolean, sends: boolean) => ({
    actions: [{ text: sends ? 'Send to #deploys' : 'Read your WhatsApp chat list', title: null, quoted: false }],
    note: null,
    warn: false,
    quick,
    message: sends ? 'Deploy done' : null,
    sends,
    others: 0,
    steps: null,
    edit: null,
    email: null,
    accounted: true,
  })
  const tool = 'mcp__plugin_slack_slack__slack_send_message'

  it('a read gets Yes and No', () => {
    expect(quickAnswers(call({ tool_name: 'mcp__whatsapp__list_chats', plain: words(true, false) }))).toMatchObject({
      weight: 'light',
    })
  })

  it('a send Seti found quick gets answers without Always, under a review rule too', () => {
    const plainSend = call({ tool_name: tool, plain: words(true, true), suggestions: [tool] })
    expect(quickAnswers(plainSend)).toEqual({ weight: 'light', kind: 'permission', always: false })
    expect(quickAnswers(call({ tool_name: tool, plain: words(true, true), kind: 'review' }))).toEqual({
      weight: 'light',
      kind: 'permission',
      always: false,
    })
  })

  it('a broadcast, an attachment or an unknown name gets only Open, reviewed or not', () => {
    expect(quickAnswers(call({ tool_name: tool, plain: words(false, true) }))).toEqual({ weight: 'serious' })
    expect(quickAnswers(call({ tool_name: tool, plain: words(false, true), kind: 'review' }))).toEqual({
      weight: 'serious',
    })
  })

  it('a review-held read in the generic form gets only Open, since its words are not whole', () => {
    const generic = { ...words(true, false), accounted: false }
    expect(quickAnswers(call({ tool_name: 'mcp__linear__list_issues', plain: generic, kind: 'review' }))).toEqual({
      weight: 'serious',
    })
  })

  it('a review-held call without plain words gets only Open', () => {
    expect(quickAnswers(call({ tool_name: 'mcp__chat__send_message', kind: 'review' }))).toEqual({ weight: 'serious' })
  })
})
