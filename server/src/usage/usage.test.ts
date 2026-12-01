import type { MessageBody } from '@seti/shared'
import { beforeEach, describe, expect, it } from 'vitest'
import { audit } from '../audit.js'
import { messages, sql, tasks } from '../db.js'
import { taskArchives } from '../store/archive.js'
import { assistant, toolResult, toolUse } from '../subtask-fixtures.js'
import { migrateWith } from '../test-migration.js'
import { backfillToolUsage } from './backfill.js'
import { safeName, typedCommand } from './tally.js'

interface Counted {
  kind: string
  name: string
  calls: number
  errors: number
  asks: number
  asks_denied: number
  refused: number
}

const FAST = { rows: 2, pauseMs: 0 }
let task = ''
let serial = 0

async function newTask(): Promise<string> {
  const id = `usage-${String(++serial).padStart(4, '0')}`
  await tasks.insert({ id, title: `Agent ${String(serial)}`, repo_id: null, cwd: '/tmp', worktree: false, pr_urls: [] })
  return id
}

const send = async (body: MessageBody, taskId = task) => (await messages.insert(taskId, body, [])).id
const call = async (id: string, name: string, input: Record<string, unknown> = {}, parent: string | null = null) =>
  send(assistant([toolUse(id, name, input)], parent))

async function counted(taskId = task): Promise<Counted[]> {
  return sql<Counted[]>`SELECT kind, name, SUM(calls)::int AS calls, SUM(errors)::int AS errors,
      SUM(asks)::int AS asks, SUM(asks_denied)::int AS asks_denied, SUM(refused)::int AS refused
    FROM tool_usage WHERE task_id = ${taskId} GROUP BY kind, name ORDER BY kind, name`
}

const decide = async (actor: 'user' | 'system', allow: boolean, tool: string) =>
  audit.record({
    actor,
    kind: allow ? 'task.permission_allowed' : 'task.permission_denied',
    subject_type: 'task',
    subject_id: task,
    summary: 'decided',
    detail: { tool },
  })

const ZERO = { calls: 0, errors: 0, asks: 0, asks_denied: 0, refused: 0 }

beforeEach(async () => {
  task = await newTask()
})

describe('names', () => {
  it('keeps safe names and buckets the rest as other', () => {
    expect(safeName('Bash')).toBe('Bash')
    expect(safeName('freya-dev:postmortem')).toBe('freya-dev:postmortem')
    expect(safeName('x'.repeat(65))).toBe('other')
    expect(safeName('rm -rf /')).toBe('other')
    expect(safeName('/home/user/secret')).toBe('other')
  })

  it('reads a typed command, not a path', () => {
    expect(typedCommand('/review 12')).toBe('review')
    expect(typedCommand('  /compact')).toBe('compact')
    expect(typedCommand('/src/x is wrong')).toBeNull()
    expect(typedCommand('please /review')).toBeNull()
  })
})

describe('live counting', () => {
  it('counts each kind under its name and never an input', async () => {
    await call('c1', 'Bash', { command: 'cat /etc/secret-file' })
    await call('c2', 'mcp__plugin_slack_slack__slack_send_message', { text: 'hello there' })
    await call('c3', 'mcp__seti__set_status', { status: 'busy' })
    await call('c4', 'Skill', { skill: 'dataviz', args: 'a chart of revenue' })
    await call('c5', 'mcp__bad server__x', {})
    await send({ kind: 'prompt', payload: { text: '/freya:release now' } })
    await send({ kind: 'prompt', payload: { text: '/compact', auto: true } })
    expect(await counted()).toEqual([
      { ...ZERO, kind: 'builtin', name: 'Bash', calls: 1 },
      { ...ZERO, kind: 'command', name: 'freya:release', calls: 1 },
      { ...ZERO, kind: 'mcp', name: 'other/x', calls: 1 },
      { ...ZERO, kind: 'mcp', name: 'plugin_slack_slack/slack_send_message', calls: 1 },
      { ...ZERO, kind: 'seti', name: 'set_status', calls: 1 },
      { ...ZERO, kind: 'skill', name: 'dataviz', calls: 1 },
    ])
    const stored = JSON.stringify(await sql`SELECT * FROM tool_usage WHERE task_id = ${task}`)
    expect(stored).not.toContain('secret')
    expect(stored).not.toContain('hello')
  })

  it('counts an error against the call it ends, and forgets ended calls', async () => {
    await call('e1', 'Edit')
    await call('e2', 'Edit')
    await send(toolResult('e1', 'failed', { isError: true }))
    await send(toolResult('e2', 'done'))
    expect(await counted()).toEqual([{ ...ZERO, kind: 'builtin', name: 'Edit', calls: 2, errors: 1 }])
    expect(await sql`SELECT * FROM tool_usage_open WHERE task_id = ${task}`).toHaveLength(0)
  })

  it('counts the calls inside a subagent thread', async () => {
    await call('a1', 'Agent', { description: 'look', prompt: 'look around' })
    await call('s1', 'Read', { file_path: '/x' }, 'a1')
    await send(toolResult('s1', 'nope', { parent: 'a1', isError: true }))
    expect(await counted()).toEqual([
      { ...ZERO, kind: 'builtin', name: 'Agent', calls: 1 },
      { ...ZERO, kind: 'builtin', name: 'Read', calls: 1, errors: 1 },
    ])
  })

  it('counts asks the user answered and calls Seti refused, not allows by the rules', async () => {
    await decide('user', true, 'Bash')
    await decide('user', false, 'mcp__plugin_slack_slack__slack_send_message')
    await decide('system', false, 'Bash')
    await decide('system', true, 'Bash')
    expect(await counted()).toEqual([
      { ...ZERO, kind: 'builtin', name: 'Bash', asks: 1, refused: 1 },
      { ...ZERO, kind: 'mcp', name: 'plugin_slack_slack/slack_send_message', asks: 1, asks_denied: 1 },
    ])
  })

  it('keeps counting under the agent name it had once the agent is gone', async () => {
    await call('g1', 'Grep')
    await sql`DELETE FROM task WHERE id = ${task}`
    const [row] = await sql<{ agent: string }[]>`SELECT agent FROM tool_usage WHERE task_id = ${task}`
    expect(row?.agent).toMatch(/^Agent /)
  })
})

describe('tool_usage migration', () => {
  it('cuts after every stored row, so live counting starts with the next one', async () => {
    const seed = `INSERT INTO task (id, title, cwd, status, created_at, updated_at)
        VALUES ('old', 'old', '/tmp', 'idle', '', '');
      INSERT INTO task_message (task_id, kind, payload, created_at) VALUES ('old', 'prompt', '{"text":"/x"}', '');`
    const outcome = await migrateWith('tool_usage', seed, async (tx) => {
      const [state] = await tx<{ cut: number; max: number }[]>`SELECT cut::int AS cut,
        (SELECT MAX(id)::int FROM task_message) AS max FROM tool_usage_backfill`
      return state
    })
    expect(outcome?.cut).toBe(outcome?.max)
  })
})

describe('backfill', () => {
  /** Moves the cut to now, as if everything stored so far was written before counting began. */
  async function cutHere(after = ''): Promise<void> {
    await sql`DELETE FROM tool_usage`
    await sql`DELETE FROM tool_usage_hour`
    await sql`DELETE FROM tool_usage_open`
    await sql`DELETE FROM tool_usage_backfill`
    await sql`INSERT INTO tool_usage_backfill (cut, audit_cut, after_task)
      SELECT last_value, (SELECT COALESCE(MAX(id), 0) FROM audit_event), ${after} FROM task_message_id_seq`
  }

  it('counts what was stored before the cut once and what came after live', async () => {
    await call('b1', 'Bash')
    await call('b2', 'Bash')
    await send(toolResult('b1', 'x', { isError: true }))
    await decide('user', false, 'Bash')
    await cutHere()
    await call('b3', 'Bash')
    await decide('user', true, 'Bash')

    expect(await backfillToolUsage(FAST)).toBeGreaterThan(0)
    expect(await backfillToolUsage(FAST)).toBe(0)
    expect(await sql`SELECT * FROM tool_usage_backfill`).toHaveLength(0)
    expect(await counted()).toEqual([
      { ...ZERO, kind: 'builtin', name: 'Bash', calls: 3, errors: 1, asks: 2, asks_denied: 1 },
    ])
  })

  it('reads an archived agent from its archive', async () => {
    await call('r1', 'Read')
    await send(toolResult('r1', 'gone', { isError: true }))
    await taskArchives.archive(task, 'user')
    await cutHere()
    await backfillToolUsage(FAST)
    expect(await counted()).toEqual([{ ...ZERO, kind: 'builtin', name: 'Read', calls: 1, errors: 1 }])
  })

  it('resumes after the last agent it finished and never counts that agent again', async () => {
    const done = task
    await call('d1', 'Glob')
    const next = await newTask()
    await send(assistant([toolUse('n1', 'Glob', {})]), next)
    await cutHere(done)
    await backfillToolUsage(FAST)
    expect(await counted(done)).toEqual([])
    expect(await counted(next)).toEqual([{ ...ZERO, kind: 'builtin', name: 'Glob', calls: 1 }])
  })
})
