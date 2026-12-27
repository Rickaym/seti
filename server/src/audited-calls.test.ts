import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { PermissionResult } from '@anthropic-ai/claude-agent-sdk'
import type { AuditedCall, AuditedCalls, PermissionRequest, RuntimeEvent, Task, ToolCall } from '@seti/shared'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { asAgent } from './access.js'
import { createApp } from './app.js'
import { followAudited, saveAudited } from './audited-calls.js'
import { askNextTime, markAuditedSeen } from './audited-list.js'
import { decideCodexCall, decideRelayedCall } from './codex-decide.js'
import { sql, tasks } from './db.js'
import { addPermissionRule, answerPermission } from './permission-rules.js'
import { approvalCeilings } from './store/approval-ceilings.js'
import { auditEvents } from './store/audit.js'
import { auditedCalls } from './store/audited-calls.js'
import { codexSettings } from './store/codex-settings.js'
import { permissionRequests, permissionRules } from './store/permissions.js'
import { userApi } from './test-api.js'
import { EA_AUTH } from './test-auth.js'
import { noteCallRow, trackToolCalls } from './tool-calls.js'
import { turnAnswers } from './turn-asks.js'

const { send, sendOk } = userApi(createApp())
const cwd = mkdtempSync(path.join(tmpdir(), 'seti-audited-'))
const signal = new AbortController().signal

async function agent(id: string, runtime: 'claude' | 'codex' | 'gemini'): Promise<Task> {
  await tasks.insert({ id, title: `The ${id}`, repo_id: null, cwd, worktree: false, pr_urls: [] })
  await sql`UPDATE task SET runtime = ${runtime}, sandbox = 0 WHERE id = ${id}`
  const task = await tasks.get(id)
  if (task === undefined) {
    throw new Error('the task was not stored')
  }
  return task
}

// Outside the sandbox no built-in rule runs a shell line, so only the user's rules let one run.
const claude = await agent('audited-claude', 'claude')
const codex = await agent('audited-codex', 'codex')
const gemini = await agent('audited-gemini', 'gemini')
const everyone = [claude, codex, gemini]

const RULE = 'Bash(deploy:*)'
const shell = (command: string, callId = 'call-1'): ToolCall => ({
  callId,
  kind: 'shell',
  name: 'Bash',
  input: { command },
  shell: { action: 'run', command },
})

interface Asked {
  task?: Task
  id?: string
  rule?: string
  plans?: boolean | undefined
}

/** What Claude Code asks once a rule Seti gave it as an ask rule names the call. */
const claudeAsks = async (command: string, { task = claude, id = 'toolu_1', rule = RULE, ...given }: Asked = {}) => {
  const plans = 'plans' in given ? given.plans : false
  const ruleContent = /^Bash\((.*)\)$/.exec(rule)?.[1]
  const options = {
    toolUseID: id,
    requestId: 'req_1',
    matchedAskRule: { toolName: 'Bash', ruleContent },
  }
  const call = { tool: 'Bash', input: { command }, options, cwd, ...(plans === undefined ? {} : { plans }) }
  const { result } = await turnAnswers['permission.ask'](task.id, call, signal)
  return result as PermissionResult
}

const records = async (): Promise<AuditedCall[]> => (await auditedCalls.list({ seen: true, limit: 50 })).calls

/** The one request a task waits on, which is then denied. */
async function asked(task: Task): Promise<PermissionRequest> {
  await vi.waitFor(async () => {
    expect(await permissionRequests.pending(task.id)).toHaveLength(1)
  })
  const [request] = await permissionRequests.pending(task.id)
  if (request === undefined) {
    throw new Error('no request')
  }
  await answerPermission(task, request.id, { decision: 'deny' })
  return request
}

const rulesDecide = async (on: boolean) => codexSettings.set({ ...(await codexSettings.get()), evaluator_decides: on })

beforeEach(async () => {
  await rulesDecide(true)
})

afterEach(async () => {
  vi.restoreAllMocks()
  for (const scope of [null, ...everyone.map((task) => task.id)]) {
    for (const rule of await permissionRules.list(scope)) {
      await permissionRules.remove(scope, rule.id)
    }
  }
  await sql`DELETE FROM audited_call`
  await sql`UPDATE task SET approval_ceiling = NULL, bypass_until = NULL`
})

describe('a call an Audit rule names', () => {
  it('runs on every runtime once it is saved, with the rule and its scope', async () => {
    await addPermissionRule(null, { behavior: 'audit', rule: RULE })
    expect((await claudeAsks('deploy web')).behavior).toBe('allow')
    expect(await decideCodexCall(codex.id, shell('deploy web'), signal)).toEqual({ allow: true })
    expect(await decideCodexCall(gemini.id, shell('deploy web'), signal)).toEqual({ allow: true })
    const saved = await records()
    expect(new Set(saved.map((call) => call.task_id))).toEqual(new Set(everyone.map((task) => task.id)))
    expect(saved).toHaveLength(everyone.length)
    for (const call of saved) {
      expect(call).toMatchObject({ rule: RULE, rule_global: true, rule_now: 'audit', state: 'running', seen_at: null })
      expect(call.summary).toContain('deploy web')
    }
    expect(await permissionRequests.pending(claude.id)).toEqual([])
    const { events } = await auditEvents.page({ limit: 10, kind: 'task.call_audited' })
    expect(new Set(events.map((event) => event.subject_id))).toEqual(new Set(everyone.map((task) => task.id)))
  })

  it("saves a tool server's call the relay decides, for any runtime", async () => {
    await addPermissionRule(claude, { behavior: 'audit', rule: 'mcp__tracker__close' })
    const call: ToolCall = {
      callId: 'host-1',
      kind: 'mcp',
      name: 'mcp__tracker__close',
      input: { id: 7 },
      mcp: { server: 'tracker', tool: 'close' },
    }
    expect(await decideRelayedCall(claude.id, call, signal)).toMatchObject({ allow: true })
    expect(await records()).toEqual([expect.objectContaining({ tool_name: 'mcp__tracker__close', rule_global: false })])
  })

  it('asks when an Ask rule of either scope names it too, and saves nothing', async () => {
    await addPermissionRule(null, { behavior: 'ask', rule: 'Bash(deploy web:*)' })
    await addPermissionRule(claude, { behavior: 'audit', rule: RULE })
    await addPermissionRule(codex, { behavior: 'audit', rule: RULE })
    const held = claudeAsks('deploy web')
    expect((await asked(claude)).reason).toMatch(/Your Ask rule holds this: Bash\(deploy web:\*\)/)
    expect((await held).behavior).toBe('deny')
    const other = decideCodexCall(codex.id, shell('deploy web'), signal)
    await asked(codex)
    expect((await other).allow).toBe(false)
    expect(await records()).toEqual([])
  })

  it('is saved in bypass too', async () => {
    await addPermissionRule(claude, { behavior: 'audit', rule: RULE })
    await sql`UPDATE task SET bypass_until = ${new Date(Date.now() + 3_600_000).toISOString()} WHERE id = ${claude.id}`
    expect((await claudeAsks('deploy web')).behavior).toBe('allow')
    expect(await records()).toHaveLength(1)
  })

  it('asks when the record cannot be written, saying so', async () => {
    await addPermissionRule(null, { behavior: 'audit', rule: RULE })
    vi.spyOn(process.stderr, 'write').mockReturnValue(true)
    vi.spyOn(auditedCalls, 'insert').mockRejectedValue(new Error('disk full'))
    const held = claudeAsks('deploy web')
    const request = await asked(claude)
    expect(request.reason).toMatch(/could not/i)
    expect(request.suggestions).toEqual([])
    expect((await held).behavior).toBe('deny')
    const other = decideCodexCall(codex.id, shell('deploy web'), signal)
    expect((await asked(codex)).reason).toMatch(/could not/i)
    expect((await other).allow).toBe(false)
  })

  it('asks for a line with a step it does not name, and in plan mode', async () => {
    await addPermissionRule(claude, { behavior: 'audit', rule: RULE })
    const partly = claudeAsks('deploy web && terraform apply')
    expect((await asked(claude)).reason).toMatch(/Audit rule/)
    await partly
    await addPermissionRule(claude, { behavior: 'audit', rule: 'Edit' })
    const edit = async (plans: boolean) => {
      const input = { file_path: path.join(cwd, 'a.txt'), old_string: 'a', new_string: 'b' }
      const options = { toolUseID: `toolu_${String(plans)}`, requestId: 'req_1' }
      return turnAnswers['permission.ask'](claude.id, { tool: 'Edit', input, options, cwd, plans }, signal)
    }
    const planned = edit(true)
    await asked(claude)
    await planned
    expect(await records()).toEqual([])
    await edit(false)
    expect(await records()).toEqual([expect.objectContaining({ tool_name: 'Edit' })])
  })

  it('asks when the hook did not say whether the agent plans', async () => {
    await addPermissionRule(claude, { behavior: 'audit', rule: RULE })
    const held = claudeAsks('deploy web', { plans: undefined })
    expect((await asked(claude)).reason).toMatch(/could not tell if the agent plans/)
    expect((await held).behavior).toBe('deny')
    expect(await records()).toEqual([])
  })

  it("asks for Claude Code's own reason, which names no rule", async () => {
    await addPermissionRule(claude, { behavior: 'audit', rule: RULE })
    const reason = 'This command changes a file that runs code'
    const ask = async (description: string, decisionReason?: string) => {
      const options = { toolUseID: `toolu_${description}`, requestId: 'req_1', decisionReason }
      const input = { command: 'deploy web', description }
      return turnAnswers['permission.ask'](claude.id, { tool: 'Bash', input, options, cwd, plans: false }, signal)
    }
    const held = ask('Ship it', reason)
    expect((await asked(claude)).reason).toBe(reason)
    await held
    const repeated = ask(reason, reason)
    await asked(claude)
    await repeated
    expect(await records(), "the agent's description cannot hide the reason").toEqual([])
    await ask('Ship it now')
    expect(await records()).toHaveLength(1)
  })

  it('says where a long command was cut, and keeps its start and its end', async () => {
    await addPermissionRule(claude, { behavior: 'audit', rule: RULE })
    await saveAudited(claude, {
      tool: 'Bash',
      callId: 'long',
      input: { command: `deploy web ${'x'.repeat(20_000)} && deploy --last` },
      rule: { text: RULE, taskId: null },
    })
    const [record] = await records()
    for (const text of [record?.input ?? '', record?.summary ?? '']) {
      expect(text).toMatch(/deploy web x+ \[Seti cut \d+ characters\] x+ && deploy --last/)
    }
    expect(record?.input.length).toBeLessThanOrEqual(8000)
    expect(record?.summary.length).toBeLessThanOrEqual(300)
  })

  it('hides a password a command or its input holds', async () => {
    const login = ['ada', 'hunter2'].join(':')
    await saveAudited(claude, {
      tool: 'Bash',
      callId: 'secrets',
      input: { command: `curl -u ${login} x; DB_PASS=hunter2 mysql -phunter2`, pwd: 'hunter2' },
      rule: { text: RULE, taskId: null },
    })
    const saved = JSON.stringify(await records())
    expect(saved).toContain('curl -u')
    expect(saved).not.toContain('hunter2')
  })

  it('makes one record of a call asked about twice, and keeps secrets out of it', async () => {
    await addPermissionRule(claude, { behavior: 'audit', rule: RULE })
    const token = `ghp_${'a1B2c3D4e5'.repeat(4)}`
    await claudeAsks(`deploy web --token ${token}`)
    await claudeAsks(`deploy web --token ${token}`)
    const saved = await records()
    expect(saved).toHaveLength(1)
    expect(JSON.stringify(saved)).toContain('deploy web')
    expect(JSON.stringify(saved)).not.toContain(token)
    const { events } = await auditEvents.page({ limit: 5, kind: 'task.call_audited' })
    expect(JSON.stringify(events)).not.toContain(token)
  })
})

describe('an agent held to a stricter regime', () => {
  it('asks where the user answers every call, and follows the audit rule once the rules decide', async () => {
    await addPermissionRule(null, { behavior: 'audit', rule: RULE })
    await approvalCeilings.set(claude.id, 'codex')
    await rulesDecide(false)
    const held = claudeAsks('deploy web')
    await asked(claude)
    expect((await held).behavior).toBe('deny')
    const own = decideCodexCall(codex.id, shell('deploy web'), signal)
    await asked(codex)
    expect((await own).allow).toBe(false)
    expect(await records()).toEqual([])
    await rulesDecide(true)
    expect((await claudeAsks('deploy web')).behavior).toBe('allow')
    expect(await records()).toHaveLength(1)
  })
})

describe('how a saved call ends', () => {
  const save = async (callId: string) =>
    saveAudited(claude, {
      tool: 'Bash',
      callId,
      input: { command: `deploy ${callId}` },
      rule: { text: RULE, taskId: null },
      shell: { command: `deploy ${callId}` },
    })
  const started = (callId: string): RuntimeEvent => ({
    v: 1,
    thread: '',
    type: 'tool.started',
    call: shell('deploy', callId),
  })
  const ended = (callId: string, status: 'ok' | 'error' | 'denied'): RuntimeEvent => ({
    v: 1,
    thread: '',
    type: 'tool.ended',
    callId,
    status,
    result: { text: '', images: 0 },
  })

  it('says how, and which message of the transcript holds it, whichever came first', async () => {
    for (const id of ['a', 'b', 'c']) {
      await save(id)
    }
    await followAudited(claude.id, [started('a'), started('b')], 41)
    await followAudited(claude.id, [ended('a', 'ok'), ended('b', 'error'), ended('c', 'denied')], 42)
    const states = (await records()).map((call) => [call.call_id, call.state, call.message_id])
    expect(states).toEqual([
      ['c', 'stopped', null],
      ['b', 'failed', 41],
      ['a', 'done', 41],
    ])
  })

  it('finds the message stored while the record was being saved', async () => {
    const insert = auditedCalls.insert
    vi.spyOn(auditedCalls, 'insert').mockImplementationOnce(async (db, call) => {
      trackToolCalls(claude.id, [started('race')])
      noteCallRow(claude.id, [started('race')], 57)
      await followAudited(claude.id, [started('race')], 57)
      return insert(db, call)
    })
    await save('race')
    expect((await records())[0]).toMatchObject({ call_id: 'race', message_id: 57 })
  })

  it('says it saw no result once the turn is over, and takes a result that comes late', async () => {
    await save('late')
    await auditedCalls.lose(claude.id)
    expect((await records())[0]?.state).toBe('unknown')
    await followAudited(claude.id, [ended('late', 'ok')], 43)
    expect((await records())[0]?.state).toBe('done')
  })
})

describe('the list to look over', () => {
  const save = async (command: string) => {
    const id = await saveAudited(claude, {
      tool: 'Bash',
      callId: null,
      input: { command },
      rule: { text: RULE, taskId: null },
      shell: { command },
    })
    if (id === null) {
      throw new Error('not saved')
    }
    return id
  }
  const listed = async (query = '') => sendOk<AuditedCalls>('GET', `/permissions/audited${query}`)

  it('lists the newest first, clears one or all up to the newest shown, and deletes nothing', async () => {
    const [first, second, third] = [await save('deploy one'), await save('deploy two'), await save('deploy three')]
    expect((await listed()).calls.map((call) => call.id)).toEqual([third, second, first])
    expect(await listed('?limit=1')).toMatchObject({ unseen: 3, more: true })
    await sendOk('POST', '/permissions/audited/seen', { ids: [second] })
    expect((await listed()).calls.map((call) => call.id)).toEqual([third, first])
    const since = await save('deploy four')
    await sendOk('POST', '/permissions/audited/seen', { through: third })
    expect((await listed()).calls.map((call) => call.id)).toEqual([since])
    expect((await listed('?seen=true')).calls).toHaveLength(4)
  })

  it('turns the rule back into Ask where it was, once', async () => {
    await addPermissionRule(null, { behavior: 'audit', rule: RULE })
    const id = await save('deploy one')
    expect(await sendOk('POST', `/permissions/audited/${id}/ask`)).toMatchObject({ rule_now: 'ask' })
    expect((await permissionRules.list(null)).map((rule) => `${rule.behavior} ${rule.rule}`)).toEqual([`ask ${RULE}`])
    expect((await send('POST', `/permissions/audited/${id}/ask`)).status).toBe(409)
    expect((await send('POST', '/permissions/audited/00000000-0000-4000-8000-000000000000/ask')).status).toBe(404)
  })

  it('lets the EA read it and refuses it and agents every change', async () => {
    const { rule } = await permissionRules.add(null, 'audit', RULE)
    const id = await save('deploy one')
    expect((await send<AuditedCalls>('GET', '/permissions/audited', undefined, EA_AUTH)).data.unseen).toBe(1)
    for (const [method, url, body] of [
      ['POST', '/permissions/audited/seen', { ids: [id] }],
      ['POST', `/permissions/audited/${id}/ask`, undefined],
      ['POST', '/permissions/rules', { behavior: 'audit', rule: 'Bash(x:*)' }],
      ['DELETE', `/permissions/rules/${String(rule.id)}`, undefined],
    ] as const) {
      expect((await send(method, url, body, EA_AUTH)).status, `${method} ${url} as the EA`).toBe(403)
    }
    const full = { ...claude, seti_control: 'full' as const }
    await expect(asAgent(full, async () => markAuditedSeen({ ids: [id] }))).rejects.toMatchObject({ status: 403 })
    await expect(asAgent(full, async () => askNextTime(id))).rejects.toMatchObject({ status: 403 })
    const adds = async () => addPermissionRule(claude, { behavior: 'audit', rule: 'Bash(x:*)' })
    await expect(asAgent(full, adds)).rejects.toMatchObject({ status: 403 })
    expect((await records())[0]?.seen_at).toBeNull()
    expect(await permissionRules.list(null)).toHaveLength(1)
  })
})
