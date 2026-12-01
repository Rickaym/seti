import {
  CHANGE_KINDS,
  PERMISSION_CAUTIONS,
  PERMISSION_REQUEST_KINDS,
  QUESTION_KINDS,
  type ChangeKind,
  type DigestedRequest,
  type HeldShare,
  type KnowledgeNote,
  type ListedChange,
  type PendingRequests,
  type PermissionRequest,
  type Question,
  type TaskListEntry,
} from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { agentRequests, questionCalls } from '@/lib/agent-requests'
import { attentionScope, scopedRequests } from '@/lib/workspace-scope'
import { requestGroups } from '@/panels/requests/groups'

const VIEWED = 'viewed'
const OTHER = 'other'
const at = (minute: number) => `2026-12-01T13:${String(minute).padStart(2, '0')}:00.000Z`

const question = (id: string, taskId: string, extra: Partial<Question>): Question =>
  ({
    id,
    task_id: taskId,
    task_title: `Agent ${taskId}`,
    group_id: id,
    position: 0,
    kind: 'choice',
    status: 'open',
    subagent_id: null,
    tool_use_id: `toolu_${id}`,
    created_at: at(1),
    ...extra,
  }) as Question

const permission = (id: string, taskId: string, extra: Partial<PermissionRequest>) =>
  ({
    id,
    task_id: taskId,
    task_title: `Agent ${taskId}`,
    state: 'pending',
    kind: 'tool',
    tool_name: 'Bash',
    caution: null,
    digest: `digest-${id}`,
    created_at: at(2),
    ...extra,
  }) as DigestedRequest<PermissionRequest>

const change = (id: string, taskId: string, kind: ChangeKind) =>
  ({ id, task_id: taskId, task_title: `Agent ${taskId}`, change: { kind }, created_at: at(3) }) as ListedChange

const note = (id: string, taskId: string | null) =>
  ({ id, proposer: 'agent', proposer_task_id: taskId, proposer_title: null, created_at: at(4) }) as KnowledgeNote

const held = (id: string, taskId: string): HeldShare => ({
  id,
  task_id: taskId,
  task_title: taskId,
  path: 'report.md',
  name: 'report.md',
  held: { reason: 'report.md does not exist', sha256: null, findings: [], at: at(5) },
})

/** Every kind and origin of request one agent can raise, then the same set for another agent. */
function raisedBy(taskId: string): PendingRequests {
  const tag = (name: string) => `${taskId}-${name}`
  return {
    questions: [
      ...QUESTION_KINDS.map((kind) => question(tag(`q-${kind}`), taskId, { kind })),
      question(tag('q-seti'), taskId, { tool_use_id: 'ask_question:1f0c' }),
      question(tag('q-subagent'), taskId, { subagent_id: 'sub-1' }),
    ],
    permissions: [
      ...PERMISSION_REQUEST_KINDS.map((kind) => permission(tag(`p-${kind}`), taskId, { kind })),
      ...PERMISSION_CAUTIONS.map((caution) => permission(tag(`p-${caution}`), taskId, { caution })),
      permission(tag('p-plan'), taskId, { tool_name: 'ExitPlanMode' }),
      permission(tag('p-mcp'), taskId, { kind: 'review', tool_name: 'mcp__seti__ask_question' }),
    ],
    access: CHANGE_KINDS.map((kind) => change(tag(`c-${kind}`), taskId, kind)),
    notes: [note(tag('n'), taskId)],
    shares: [held(tag('s'), taskId)],
  }
}

const pending: PendingRequests = (() => {
  const mine = raisedBy(VIEWED)
  const theirs = raisedBy(OTHER)
  return {
    questions: [...mine.questions, ...theirs.questions],
    permissions: [...theirs.permissions, ...mine.permissions],
    access: [...mine.access, ...theirs.access],
    notes: [...theirs.notes, note('ea-note', null), ...mine.notes],
    shares: [...theirs.shares, ...mine.shares],
  }
})()

const ids = (requests: PendingRequests | undefined) =>
  requests === undefined
    ? []
    : [...requests.questions, ...requests.permissions, ...requests.access, ...requests.notes]
        .map(({ id }) => id)
        .sort((a, b) => a.localeCompare(b))

const tasks = [
  { id: VIEWED, workspace_id: 'ws-viewed' },
  { id: OTHER, workspace_id: 'ws-other' },
] as TaskListEntry[]

const pageGroup = (requests: PendingRequests) => {
  const group = requestGroups(requests, 'all').find((each) => each.taskId === VIEWED)
  return group === undefined
    ? undefined
    : {
        questions: group.questions,
        permissions: [...group.plans, ...group.tools],
        access: group.access,
        notes: group.notes,
      }
}

describe("an agent's requests in its chat", () => {
  it('holds every kind and origin the Requests page lists for that agent, and nothing else', () => {
    const chat = agentRequests(pending, VIEWED)
    expect(ids(chat)).toEqual(ids(pageGroup(pending) as PendingRequests))
    expect(ids(chat)).toEqual(ids(raisedBy(VIEWED)))
  })

  it("keeps only the agent's own held shares", () => {
    expect(agentRequests(pending, VIEWED).shares.map(({ id }) => id)).toEqual([`${VIEWED}-s`])
  })

  it("stays whole while another workspace is open, though the page's scope drops the agent", () => {
    const scoped = scopedRequests(
      pending,
      attentionScope(tasks, (workspace) => workspace === 'ws-other'),
    )
    expect(pageGroup(scoped)).toBeUndefined()
    expect(ids(agentRequests(pending, VIEWED))).toEqual(ids(raisedBy(VIEWED)))
  })

  it('groups open questions by the call that asked them, oldest call first', () => {
    const later = question('later', VIEWED, { group_id: 'g2', created_at: at(9) })
    const second = question('second', VIEWED, { group_id: 'g1', position: 1, created_at: at(5) })
    const first = question('first', VIEWED, { group_id: 'g1', position: 0, created_at: at(5) })
    expect(questionCalls([later, second, first]).map((call) => call.map(({ id }) => id))).toEqual([
      ['first', 'second'],
      ['later'],
    ])
  })
})
