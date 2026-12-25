import {
  NO_REQUESTS,
  type DigestedRequest,
  type HeldShare,
  type PendingRequests,
  type PermissionRequest,
  type Question,
} from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { decisionTag, linkedRequest } from '@/lib/decision-link'
import { middleTruncate, noticeItems, noticeText, wantedNotices } from '@/lib/request-notices'

const AT = '2026-11-30T10:00:00.000Z'

const permission = (id: string, taskId: string, at: string = AT): DigestedRequest<PermissionRequest> => ({
  id,
  task_id: taskId,
  task_title: `Agent ${taskId}`,
  digest: 'd',
  tool_name: 'Bash',
  call_id: null,
  kind: 'tool',
  summary: 'pnpm test',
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
  created_at: at,
  decided_at: null,
  timeout_at: null,
  timed_out: false,
})

const question = (id: string, group: string, position: number): Question => ({
  id,
  group_id: group,
  task_id: 't3',
  task_title: 'Pusher',
  subagent_id: null,
  tool_use_id: group,
  position,
  header: 'Push',
  prompt: 'Push the fix?',
  kind: 'yes_no',
  multi: false,
  options: [],
  secret: null,
  server: null,
  status: 'open',
  answer: null,
  answered_by: null,
  created_at: AT,
  settled_at: null,
})

const pendingWith = (permissions: DigestedRequest<PermissionRequest>[]): PendingRequests => ({
  ...NO_REQUESTS,
  permissions,
})

const filter = {
  since: '2026-11-30T09:00:00.000Z',
  dismissed: new Set<string>(),
  shown: new Set<string>(),
  hears: (_taskId: string) => true,
}

describe('noticeItems', () => {
  it('opens only the question group that generated the push, preserving field order', async () => {
    const tag = await decisionTag('questions:\u00e7\u6771\u4eac')
    expect(tag).toBe('decision-zeFJaWvFmX-0LXbHdlilm4q3v3sQQbmtDQnRo3ig05o')
    const first = question('q1', '\u00e7\u6771\u4eac', 0)
    const second = question('q2', '\u00e7\u6771\u4eac', 1)
    const call = permission('p1', 't3')
    const requests = { ...NO_REQUESTS, questions: [second, first, question('q3', 'other', 0)], permissions: [call] }
    expect(await linkedRequest(requests, tag)).toEqual({ ...NO_REQUESTS, questions: [first, second] })
    expect(await linkedRequest(requests, await decisionTag('permission:p1'))).toEqual(pendingWith([call]))
    expect(await linkedRequest(requests, await decisionTag('permission:gone'))).toBeNull()
  })

  it('keeps an asynchronous ask quiet until its agent stops working', () => {
    const questions = [question('q1', 'ask_question:1', 0), question('q2', 'blocking', 0)]
    const items = noticeItems({ ...NO_REQUESTS, questions })
    expect(wantedNotices(items, { ...filter, working: () => true }).map((item) => item.key)).toEqual([
      'questions:blocking',
    ])
    expect(wantedNotices(items, { ...filter, working: () => false })).toEqual(items)
  })

  it('gives one notification per tool call and per question call', () => {
    const asked: Question[] = [question('q1', 'g1', 0), question('q2', 'g1', 1), question('q3', 'g2', 0)]
    const pending: PendingRequests = { ...NO_REQUESTS, permissions: [permission('p1', 't1')], questions: asked }
    const items = noticeItems(pending)
    expect(items.map((item) => item.key)).toEqual(['permission:p1', 'questions:g1', 'questions:g2'])
    expect(items[1]?.cards).toEqual(['question:q1', 'question:q2'])
    expect(noticeText(items[1]?.notice ?? { kind: 'question', questions: [] })).toBe('Push the fix? (+1 more)')
  })
})

describe('wantedNotices', () => {
  const items = noticeItems(
    pendingWith([
      permission('old', 't1', '2026-11-30T08:00:00.000Z'),
      permission('p2', 't2', '2026-11-30T09:30:00.000Z'),
      permission('p1', 't1'),
    ]),
  )

  it('keeps requests that came after this browser watched, oldest first', () => {
    expect(wantedNotices(items, filter).map((item) => item.key)).toEqual(['permission:p2', 'permission:p1'])
  })

  it('leaves out a dismissed notification, a request whose card was seen, and an agent on screen', () => {
    const keys = (over: Partial<typeof filter>) => wantedNotices(items, { ...filter, ...over }).map((item) => item.key)
    expect(keys({ dismissed: new Set(['permission:p2']) })).toEqual(['permission:p1'])
    expect(keys({ shown: new Set(['t1']) })).toEqual(['permission:p2'])
    expect(keys({ hears: (taskId) => taskId !== 't2' })).toEqual(['permission:p1'])
  })

  it('drops a request once it was answered anywhere, since it leaves the pending list', () => {
    const left = noticeItems(pendingWith([permission('p1', 't1')]))
    expect(wantedNotices(left, filter).map((item) => item.key)).toEqual(['permission:p1'])
  })
})

describe('a held share notification', () => {
  const held: HeldShare = {
    id: 's1',
    task_id: 't1',
    task_title: 'Writer',
    path: 'docs/report.md',
    name: 'report.md',
    held: { reason: 'report.md does not exist', sha256: null, findings: [], at: AT },
  }

  it('does not open a later version of the same share for a stale tap', async () => {
    const requests = { ...NO_REQUESTS, shares: [held] }
    expect(await linkedRequest(requests, await decisionTag(`share:s1:${AT}`))).toEqual(requests)
    expect(await linkedRequest(requests, await decisionTag('share:s1:previous'))).toBeNull()
  })

  it('says what changed and why, and shows while its agent is on screen', () => {
    const items = noticeItems({ ...NO_REQUESTS, shares: [held] })
    expect(items.map((item) => item.key)).toEqual([`share:s1:${AT}`])
    expect(noticeText(items[0]?.notice ?? { kind: 'share', share: held })).toBe(
      'report.md changed and was not published: report.md does not exist',
    )
    expect(wantedNotices(items, { ...filter, shown: new Set(['t1']) })).toHaveLength(1)
  })
})

describe('middleTruncate', () => {
  it('keeps both ends of a long line and leaves a short one alone', () => {
    expect(middleTruncate('git status')).toBe('git status')
    const cut = middleTruncate(`rm -rf ${'a/'.repeat(60)}build`, 21)
    expect(cut).toHaveLength(21)
    expect(cut.startsWith('rm -rf a/')).toBe(true)
    expect(cut.endsWith('/build')).toBe(true)
    expect(middleTruncate('one\n  two')).toBe('one two')
  })

  it('never splits an emoji on either side of the cut', () => {
    const cut = middleTruncate(`${'a'.repeat(9)}\u{1F600}${'b'.repeat(20)}\u{1F600}${'c'.repeat(10)}`, 21)
    expect(cut).toBe(`${'a'.repeat(9)}\u2026${'c'.repeat(10)}`)
  })
})
