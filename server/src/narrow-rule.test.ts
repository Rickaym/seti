import type { CanUseTool, PermissionResult } from '@anthropic-ai/claude-agent-sdk'
import type { AgentPermissions, PermissionRequest, Task } from '@seti/shared'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { createApp } from './app.js'
import { tasks } from './db.js'
import { narrowShape } from './narrow-rule.js'
import { endSession, runTurn } from './runner.js'
import { auditEvents } from './store/audit.js'
import { userApi } from './test-api.js'
import { EA_AUTH } from './test-auth.js'
import { waitIdle } from './wait-idle.js'

/** Asks for the command its prompt names, with Claude Code's broader prefix rule as suggestion. */
const sdk = await vi.hoisted(async () => {
  const { FakeSdk, fakeAssistant, fakeResult } = await import('./fake-sdk.js')
  const ask = async (canUseTool: CanUseTool, command: string, signal: AbortSignal): Promise<PermissionResult | null> =>
    canUseTool(
      'Bash',
      { command },
      {
        signal,
        toolUseID: 'toolu_1',
        requestId: 'req_1',
        decisionReason: 'Not allowed',
        suggestions: [
          {
            type: 'addRules',
            behavior: 'allow',
            destination: 'localSettings',
            rules: [{ toolName: 'Bash', ruleContent: `${command.split(' ')[0] ?? ''}:*` }],
          },
        ],
      },
    )
  const fake = new FakeSdk(async function* (turn) {
    const { canUseTool } = turn.session.options
    const result = canUseTool === undefined ? null : await ask(canUseTool, turn.text, turn.signal)
    yield fakeAssistant(JSON.stringify(result))
    yield fakeResult()
  })
  return { fake, query: fake.query }
})

vi.mock('@anthropic-ai/claude-agent-sdk', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  query: sdk.query,
}))

const app = createApp()
const { sendOk, send } = userApi(app)
const created: string[] = []

async function newTask(): Promise<Task> {
  const id = `narrow-task-${String(created.length + 1)}`
  await tasks.insert({ id, title: id, repo_id: null, cwd: '/tmp', worktree: false, pr_urls: [] })
  created.push(id)
  const task = await tasks.get(id)
  if (task === undefined) {
    throw new Error('no task')
  }
  return task
}

async function asked(taskId: string, command: string): Promise<PermissionRequest> {
  await runTurn(taskId, command)
  return vi.waitFor(
    async () => {
      const [request] = (await sendOk<PermissionRequest[]>('GET', `/tasks/${taskId}/permission-requests`)).filter(
        (r) => r.state === 'pending',
      )
      if (request === undefined) {
        throw new Error('No request waits yet')
      }
      return request
    },
    { interval: 10 },
  )
}

async function answer(task: Task, request: PermissionRequest, body: Record<string, unknown>): Promise<void> {
  await sendOk('POST', `/tasks/${task.id}/permission-requests/${request.id}`, body)
  await waitIdle(task.id)
}

afterAll(async () => {
  for (const id of created) {
    await endSession(id)
  }
})

describe('narrowShape', () => {
  it('names the exact command, file, host or MCP tool', () => {
    expect(narrowShape('Bash', { command: 'pnpm test --filter ui' })).toBe('Bash(pnpm test --filter ui)')
    expect(narrowShape('Write', { file_path: '/repo/src/a.ts' })).toBe('Edit(//repo/src/a.ts)')
    expect(narrowShape('Read', { file_path: '/etc/hosts' })).toBe('Read(//etc/hosts)')
    expect(narrowShape('WebFetch', { url: 'https://Docs.example.com/a?b=1' })).toBe('WebFetch(domain:docs.example.com)')
    expect(narrowShape('mcp__linear__get_issue', { id: 'A-1' })).toBe('mcp__linear__get_issue')
  })

  it('offers nothing a wildcard, a pattern, a send or Seti itself would widen', () => {
    expect(narrowShape('Bash', { command: 'rm *.log' })).toBeNull()
    expect(narrowShape('Bash', { command: 'echo $(date)' })).toBeNull()
    expect(narrowShape('Bash', { command: 'a\nb' })).toBeNull()
    expect(narrowShape('Bash', { command: 'timeout:5 make' })).toBeNull()
    expect(narrowShape('Bash', { command: 'wa send --to ops --message hi' })).toBeNull()
    expect(narrowShape('Edit', { file_path: '/repo/src/[id].ts' })).toBeNull()
    expect(narrowShape('Edit', { file_path: 'src/a.ts' })).toBeNull()
    expect(narrowShape('mcp__seti__request_change', {})).toBeNull()
    expect(narrowShape('mcp__shared__run', {})).toBeNull()
    expect(narrowShape('Agent', { subagent_type: 'x' })).toBeNull()
  })
})

describe('the narrow rule a request offers', () => {
  it('appears after three allows of the same call and adds only that call for the agent', async () => {
    const task = await newTask()
    for (let i = 0; i < 3; i += 1) {
      const request = await asked(task.id, 'make deploy')
      expect(request.narrow).toBeNull()
      await answer(task, request, { decision: 'allow' })
    }
    const other = await asked(task.id, 'make lint')
    expect(other.narrow, 'another command counts apart').toBeNull()
    await answer(task, other, { decision: 'allow' })

    const fourth = await asked(task.id, 'make deploy')
    expect(fourth.suggestions).toEqual(['Bash(make:*)'])
    expect(fourth.narrow).toBe('Bash(make deploy)')
    const byEa = await send(
      'POST',
      `/tasks/${task.id}/permission-requests/${fourth.id}`,
      {
        decision: 'always',
        narrow: true,
      },
      EA_AUTH,
    )
    expect(byEa.status).toBe(403)
    await answer(task, fourth, { decision: 'always', narrow: true })

    const own = (await sendOk<AgentPermissions>('GET', `/tasks/${task.id}/permissions`)).own
    expect(own.map((rule) => [rule.behavior, rule.rule])).toEqual([['allow', 'Bash(make deploy)']])
    await auditEvents.settled()
    const allowed = await auditEvents.latest('task.permission_allowed')
    expect(allowed?.summary).toContain('always allowed Bash(make deploy)')
  })

  it('refuses a narrow answer on a request that offers none', async () => {
    const task = await newTask()
    const request = await asked(task.id, 'make release')
    const refused = await send('POST', `/tasks/${task.id}/permission-requests/${request.id}`, {
      decision: 'always',
      narrow: true,
    })
    expect(refused.status).toBe(409)
    await answer(task, request, { decision: 'deny' })
  })
})
