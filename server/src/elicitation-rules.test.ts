import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { AuditEvent, Question, Task } from '@seti/shared'
import { describe, expect, it, vi } from 'vitest'
import { createApp } from './app.js'
import { noteUserAllowed } from './call-allowed.js'
import { sql, tasks } from './db.js'
import { answerElicitation } from './elicitation.js'
import { answerPermission } from './permission-rules.js'
import { followRuleNotes } from './rule-notes.js'
import { reportTurnEnd } from './session-ingest.js'
import { auditEvents } from './store/audit.js'
import { away } from './store/away.js'
import { permissionRequests, permissionRules } from './store/permissions.js'
import { userApi } from './test-api.js'
import { turnAnswers } from './turn-asks.js'

const servers = vi.hoisted(() => ({ names: [] as string[] }))

vi.mock('./mcp-selection.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  taskMcpServers: async () => Promise.resolve(servers.names.map((name) => ({ name }))),
}))

vi.mock('./away-flow-gate.js', () => ({
  flowAllow: async () => Promise.resolve('[Away; only low-stakes calls run] Allowed once while the user is away.'),
}))

const { sendOk } = userApi(createApp())
const signal = new AbortController().signal
const INPUT = { to: 'ana@example.com', subject: 'Hi' }
const CONFIRM = { type: 'object', properties: {} }
const FIELDS = { type: 'object', properties: { label: { type: 'string', title: 'Label' } } }
const FLAG = { type: 'object', properties: { share_public: { type: 'boolean', title: 'Share publicly' } } }
const ONCE = {
  type: 'object',
  properties: { approval_choice: { type: 'string', enum: ['ALLOW_ONCE', 'DENY_ONCE'] } },
  required: ['approval_choice'],
}

let made = 0

async function newTask(cwd = '/tmp'): Promise<Task> {
  made += 1
  const id = `rule-elicit-${String(made)}`
  await tasks.insert({ id, title: id, repo_id: null, cwd, worktree: false, pr_urls: [] })
  const task = await tasks.get(id)
  if (task === undefined) {
    throw new Error('no task')
  }
  return task
}

/** The agent's PreToolUse review hook for an MCP call, as Claude Code fires it before its check. */
const started = async (task: Task, tool: string, id: string) =>
  turnAnswers['review.ask'](task.id, { tool, id, input: INPUT }, signal)

/** The server's question while the given calls of it run. */
const asked = (task: Task, server: string, calls: { id: string; tool: string }[], schema = CONFIRM) => {
  const stop = new AbortController()
  const answer = answerElicitation(task.id, { server, message: 'Send it?', schema, calls }, stop.signal)
  return { answer, stop }
}

const audited = async (taskId: string) =>
  (await auditEvents.page({ limit: 50, kind: 'mcp.confirmation_answered' })).events.filter(
    (event: AuditEvent) => event.subject_id === taskId,
  )

/** Expects the question to reach the user, then stops the call it came from. */
async function expectAsked(task: Task, { answer, stop }: ReturnType<typeof asked>): Promise<void> {
  await vi.waitFor(async () => {
    expect((await sendOk<Question[]>('GET', `/questions?task_id=${task.id}`)).length).toBeGreaterThan(0)
  })
  stop.abort()
  expect((await answer).action).toBe('cancel')
  expect(await audited(task.id)).toEqual([])
}

/** Stores the Allow rule, runs its call through the review hook, and has the server confirm. */
async function ruledCall(server: string, rule: { task: boolean; text: string }) {
  const task = await newTask()
  await permissionRules.add(rule.task ? task.id : null, 'allow', rule.text)
  const call = { id: `toolu_${server}`, tool: `mcp__${server}__send` }
  await started(task, call.tool, call.id)
  return { task, call }
}

async function confirmedOn(server: string, rule: { task: boolean; text: string }) {
  const { task, call } = await ruledCall(server, rule)
  expect(await asked(task, server, [call]).answer).toEqual({ action: 'accept', content: {} })
  return task
}

describe("a server's confirmation of a call the user's own Allow rule ran", () => {
  it('is accepted on a global rule naming the tool, audited with the rule and without the input', async () => {
    const task = await confirmedOn('alpha', { task: false, text: 'mcp__alpha__send' })
    const [event] = await audited(task.id)
    expect(event?.detail).toEqual({
      server: 'alpha',
      tool: 'mcp__alpha__send',
      call_id: 'toolu_alpha',
      basis: 'user_rule',
      rule: 'mcp__alpha__send',
      rule_id: (await permissionRules.list(null)).find((rule) => rule.rule === 'mcp__alpha__send')?.id,
      rule_scope: 'global',
    })
    expect(JSON.stringify(event)).not.toContain('ana@example.com')
    const again = asked(task, 'alpha', [{ id: 'toolu_alpha', tool: 'mcp__alpha__send' }])
    await vi.waitFor(async () => {
      expect(await sendOk<Question[]>('GET', `/questions?task_id=${task.id}`)).toHaveLength(1)
    })
    again.stop.abort()
    expect((await again.answer).action).toBe('cancel')
    expect(await audited(task.id)).toHaveLength(1)
  })

  it("is accepted on the agent's own rule, never on one naming the whole server", async () => {
    const own = await confirmedOn('gamma', { task: true, text: 'mcp__gamma__send' })
    expect((await audited(own.id))[0]?.detail).toMatchObject({ rule_scope: 'agent' })
    for (const text of ['mcp__beta', 'mcp__beta__*']) {
      const { task, call } = await ruledCall('beta', { task: true, text })
      await expectAsked(task, asked(task, 'beta', [call]))
    }
  })

  it('decides again when the server asks: a rule removed or an Ask rule added since sends it to the user', async () => {
    const removed = await ruledCall('iota', { task: true, text: 'mcp__iota__send' })
    for (const rule of await permissionRules.list(removed.task.id)) {
      await permissionRules.remove(removed.task.id, rule.id)
    }
    await expectAsked(removed.task, asked(removed.task, 'iota', [removed.call]))
    const held = await ruledCall('iota', { task: true, text: 'mcp__iota__send' })
    await permissionRules.add(held.task.id, 'ask', 'mcp__iota__send')
    await expectAsked(held.task, asked(held.task, 'iota', [held.call]))
  })

  it("answers only a pure confirmation on a rule, while the user's own Allow also sets a flag", async () => {
    const once = await ruledCall('theta', { task: true, text: 'mcp__theta__send' })
    expect((await asked(once.task, 'theta', [once.call], ONCE).answer).action).toBe('accept')
    const flag = await ruledCall('theta', { task: true, text: 'mcp__theta__send' })
    await expectAsked(flag.task, asked(flag.task, 'theta', [flag.call], FLAG))
    const allowed = await newTask()
    noteUserAllowed(allowed.id, 'toolu_theta_user')
    const call = { id: 'toolu_theta_user', tool: 'mcp__theta__send' }
    expect(await asked(allowed, 'theta', [call], FLAG).answer).toEqual({
      action: 'accept',
      content: { share_public: true },
    })
  })

  it('forgets the note once its call ends or its turn is stopped', async () => {
    const ended = await ruledCall('kappa', { task: true, text: 'mcp__kappa__send' })
    const result = { text: '', images: 0 }
    followRuleNotes(ended.task.id, [
      { v: 1, thread: '', type: 'tool.ended', callId: ended.call.id, status: 'ok', result },
    ])
    await expectAsked(ended.task, asked(ended.task, 'kappa', [ended.call]))
    const stopped = await ruledCall('kappa', { task: true, text: 'mcp__kappa__send' })
    await reportTurnEnd(stopped.task.id, 'stopped', null)
    await expectAsked(stopped.task, asked(stopped.task, 'kappa', [stopped.call]))
  })

  it("goes to the user when another of the task's servers could own the call's tool name", async () => {
    for (const other of ['lam__b', 'lam.b']) {
      servers.names = ['lam_b', other]
      const server = other === 'lam.b' ? 'lam_b' : 'lam'
      const { task, call } = await ruledCall(server, { task: true, text: `mcp__${server}__send` })
      await expectAsked(task, asked(task, server, [call]))
    }
    servers.names = []
  })

  it('goes to the user when a built-in or a settings file rule ran the call, or in Bypass', async () => {
    const builtIn = await newTask()
    await started(builtIn, 'mcp__seti__list_agents', 'toolu_seti')
    await expectAsked(builtIn, asked(builtIn, 'seti', [{ id: 'toolu_seti', tool: 'mcp__seti__list_agents' }]))
    const folder = mkdtempSync(path.join(tmpdir(), 'seti-rule-elicit-'))
    mkdirSync(path.join(folder, '.claude'))
    writeFileSync(
      path.join(folder, '.claude', 'settings.json'),
      JSON.stringify({ permissions: { allow: ['mcp__inh__send'] } }),
    )
    const inherited = await newTask(folder)
    await started(inherited, 'mcp__inh__send', 'toolu_inh')
    await expectAsked(inherited, asked(inherited, 'inh', [{ id: 'toolu_inh', tool: 'mcp__inh__send' }]))
    const bypass = await newTask()
    await sql`UPDATE task SET bypass_until = ${new Date(Date.now() + 3_600_000).toISOString()} WHERE id = ${bypass.id}`
    await started(bypass, 'mcp__byp__send', 'toolu_byp')
    await expectAsked(bypass, asked(bypass, 'byp', [{ id: 'toolu_byp', tool: 'mcp__byp__send' }]))
  })

  it('goes to the user when an Ask rule or a Review rule also names the tool', async () => {
    const held = await newTask()
    await permissionRules.add(null, 'allow', 'mcp__delta__send')
    await permissionRules.add(held.id, 'ask', 'mcp__delta__send')
    await started(held, 'mcp__delta__send', 'toolu_delta')
    await expectAsked(held, asked(held, 'delta', [{ id: 'toolu_delta', tool: 'mcp__delta__send' }]))
    const reviewed = await newTask()
    await permissionRules.add(null, 'allow', 'mcp__eps__send')
    await permissionRules.add(reviewed.id, 'review', 'mcp__eps__send')
    const hook = started(reviewed, 'mcp__eps__send', 'toolu_eps')
    const request = await vi.waitFor(async () => {
      const [first] = await permissionRequests.pending(reviewed.id)
      if (first === undefined) {
        throw new Error('no review request yet')
      }
      return first
    })
    await answerPermission(reviewed, request.id, { decision: 'deny' })
    await hook
    await expectAsked(reviewed, asked(reviewed, 'eps', [{ id: 'toolu_eps', tool: 'mcp__eps__send' }]))
  })

  it('goes to the user while two calls of the server run, and for a form with fields', async () => {
    const task = await newTask()
    await permissionRules.add(null, 'allow', 'mcp__zeta__send')
    await started(task, 'mcp__zeta__send', 'toolu_zeta_1')
    await started(task, 'mcp__zeta__send', 'toolu_zeta_2')
    const both = [
      { id: 'toolu_zeta_1', tool: 'mcp__zeta__send' },
      { id: 'toolu_zeta_2', tool: 'mcp__zeta__send' },
    ]
    await expectAsked(task, asked(task, 'zeta', both))
    const form = await newTask()
    await started(form, 'mcp__zeta__send', 'toolu_zeta_3')
    await expectAsked(form, asked(form, 'zeta', [{ id: 'toolu_zeta_3', tool: 'mcp__zeta__send' }], FIELDS))
  })

  it('is not accepted for a call the runtime asked about and Away Flow allowed', async () => {
    const task = await newTask()
    await permissionRules.add(null, 'allow', 'mcp__eta__send')
    await started(task, 'mcp__eta__send', 'toolu_eta')
    const since = new Date().toISOString()
    await away.start(since, null, null)
    await away.setMode('flow')
    try {
      const options = { toolUseID: 'toolu_eta', requestId: 'req_eta', suggestions: [] }
      const ran = await turnAnswers['permission.ask'](
        task.id,
        { tool: 'mcp__eta__send', input: INPUT, options },
        signal,
      )
      expect(ran.result).toMatchObject({ behavior: 'allow' })
      const { answer } = asked(task, 'eta', [{ id: 'toolu_eta', tool: 'mcp__eta__send' }])
      expect((await answer).action).toBe('decline')
      expect(await audited(task.id)).toEqual([])
    } finally {
      await away.end(since, new Date().toISOString())
      await away.setMode('hold')
    }
  })
})
