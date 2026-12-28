import { execFileSync } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { PermissionRequest, Task, ToolCall } from '@seti/shared'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { decideCodexCall } from './codex-decide.js'
import { sql, tasks } from './db.js'
import { canUseToolFor } from './permission-requests.js'
import { addPermissionRule, answerPermission } from './permission-rules.js'
import { pushCall } from './push-asks.js'
import { permissionRequests, permissionRules } from './store/permissions.js'
import { turnAnswers } from './turn-asks.js'

vi.mock('./github.js', () => ({
  viewerLogin: async () => Promise.resolve('me'),
  gh: async () => Promise.resolve('my-org\n'),
}))

const root = mkdtempSync(path.join(tmpdir(), 'seti-ask-once-'))
// eslint-disable-next-line sonarjs/no-os-command-from-path -- tests use the git on PATH like git.ts
const git = (...args: string[]) => execFileSync('git', ['-C', root, ...args])
git('init', '-q', '-b', 'main')
git('remote', 'add', 'theirs', 'git@github.com:other/tool.git')

async function agent(id: string, runtime: 'claude' | 'codex' | 'gemini'): Promise<Task> {
  await tasks.insert({ id, title: id, repo_id: null, cwd: root, worktree: false, pr_urls: [] })
  await sql`UPDATE task SET runtime = ${runtime} WHERE id = ${id}`
  const task = await tasks.get(id)
  if (task === undefined) {
    throw new Error('the task was not stored')
  }
  return task
}

const claude = await agent('once-claude', 'claude')
const codex = await agent('once-codex', 'codex')
const gemini = await agent('once-gemini', 'gemini')

const PUSH = 'git push theirs main'
const signal = new AbortController().signal

async function pendingOf(taskId: string): Promise<PermissionRequest[]> {
  return permissionRequests.pending(taskId)
}

async function onlyRequest(taskId: string): Promise<PermissionRequest> {
  let found: PermissionRequest[] = []
  await vi.waitFor(async () => {
    found = await pendingOf(taskId)
    expect(found).toHaveLength(1)
  })
  const [request] = found
  if (request === undefined) {
    throw new Error('no request')
  }
  return request
}

const claudeAsks = async (tool: string, input: Record<string, unknown>, toolUseID: string) =>
  canUseToolFor(claude.id, signal)(
    tool,
    input,
    { signal, toolUseID, requestId: 'req_once', suggestions: [] },
    { cwd: root },
  )

afterEach(async () => {
  for (const task of [claude, codex, gemini]) {
    for (const rule of await permissionRules.list(task.id)) {
      await permissionRules.remove(task.id, rule.id)
    }
  }
})

describe('one call asks the user once', () => {
  it("asks a Claude agent's push an Ask rule holds once, with the rule's caution, and one yes runs it", async () => {
    await addPermissionRule(claude, { behavior: 'ask', rule: 'Bash(git push:*)' })
    const input = { command: PUSH }
    const hook = pushCall(claude, { tool: 'Bash', id: 'toolu_once', input, cwd: root }, signal)
    const request = await onlyRequest(claude.id)
    expect(request.caution).toBe('ask_rule')
    expect(request.reason).toMatch(/^Push to other\/tool, outside your organisations\. Your Ask rule holds this/)
    await answerPermission(claude, request.id, { decision: 'allow' })
    expect(await hook).toEqual({})
    const runtime = await claudeAsks('Bash', input, 'toolu_once')
    expect(runtime.result).toEqual({ behavior: 'allow', updatedInput: input })
    expect(await pendingOf(claude.id)).toHaveLength(0)
  })

  it("asks again when the runtime's call differs from the one the user allowed, and a no stays a no", async () => {
    await addPermissionRule(claude, { behavior: 'ask', rule: 'Bash(git push:*)' })
    const hook = pushCall(claude, { tool: 'Bash', id: 'toolu_no', input: { command: PUSH }, cwd: root }, signal)
    await answerPermission(claude, (await onlyRequest(claude.id)).id, { decision: 'deny' })
    expect(await hook).toMatchObject({ hookSpecificOutput: { permissionDecision: 'deny' } })

    const allowed = pushCall(claude, { tool: 'Bash', id: 'toolu_other', input: { command: PUSH }, cwd: root }, signal)
    await answerPermission(claude, (await onlyRequest(claude.id)).id, { decision: 'allow' })
    await allowed
    const changed = claudeAsks('Bash', { command: `${PUSH} --tags` }, 'toolu_other')
    const again = await onlyRequest(claude.id)
    await answerPermission(claude, again.id, { decision: 'deny' })
    expect((await changed).result.behavior).toBe('deny')
  })

  it('lets a reviewed MCP call the user allowed run without a second ask from its Ask rule', async () => {
    const tool = 'mcp__acme__post'
    await addPermissionRule(claude, { behavior: 'review', rule: tool })
    await addPermissionRule(claude, { behavior: 'ask', rule: tool })
    const input = { text: 'hello' }
    const review = turnAnswers['review.ask'](claude.id, { tool, id: 'toolu_review', input }, signal)
    const request = await onlyRequest(claude.id)
    expect(request.kind).toBe('review')
    await answerPermission(claude, request.id, { decision: 'allow' })
    await review
    expect((await claudeAsks(tool, input, 'toolu_review')).result.behavior).toBe('allow')
    expect(await pendingOf(claude.id)).toHaveLength(0)
  })

  it.each([
    ['Codex', codex],
    ['Gemini', gemini],
  ])('asks a %s push an Ask rule holds once, with the Ask rule caution', async (_name, task) => {
    await addPermissionRule(task, { behavior: 'ask', rule: 'Bash(git push:*)' })
    const call: ToolCall = {
      callId: `call-${task.id}`,
      kind: 'shell',
      name: 'Bash',
      input: { command: PUSH, cwd: root },
      shell: { action: 'run', command: PUSH },
    }
    const held = decideCodexCall(task.id, call, signal)
    const request = await onlyRequest(task.id)
    expect(request.caution).toBe('ask_rule')
    expect(request.reason).toMatch(/^Push to other\/tool, outside your organisations\. /)
    await answerPermission(task, request.id, { decision: 'allow' })
    expect((await held).allow).toBe(true)
    expect(await pendingOf(task.id)).toHaveLength(0)
  })

  it('refuses a Codex push a deny rule names at once, with no request', async () => {
    await addPermissionRule(codex, { behavior: 'deny', rule: 'Bash(git push:*)' })
    const call: ToolCall = {
      callId: 'call-deny',
      kind: 'shell',
      name: 'Bash',
      input: { command: PUSH, cwd: root },
      shell: { action: 'run', command: PUSH },
    }
    expect((await decideCodexCall(codex.id, call, signal)).allow).toBe(false)
    expect(await pendingOf(codex.id)).toHaveLength(0)
  })
})
