import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DEFAULT_AWAY_MESSAGE, type Task, type ToolCall } from '@seti/shared'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp } from './app.js'
import { setAway } from './away.js'
import { decideCodexCall } from './codex-decide.js'
import { sql, tasks } from './db.js'
import { callHash } from './permission-grants.js'
import { askCodexUser, canUseToolFor } from './permission-requests.js'
import { listAcks } from './request-acks.js'
import { keepLeftoverRequests } from './restart-waits.js'
import { auditEvents } from './store/audit.js'
import { codexSettings } from './store/codex-settings.js'
import { frictionStore } from './store/friction.js'
import { permissionRequests } from './store/permissions.js'

createApp()
const AWAY = `[Away] ${DEFAULT_AWAY_MESSAGE}`
const signals = () => [new AbortController().signal]

async function newTask(runtime: 'claude' | 'codex' = 'claude'): Promise<Task> {
  const id = `holds-${randomUUID().slice(0, 8)}`
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), `${id}-`))
  await tasks.insert({ id, title: id, repo_id: null, cwd, worktree: false, pr_urls: [], sandbox: false })
  await sql`UPDATE task SET runtime = ${runtime} WHERE id = ${id}`
  const task = await tasks.get(id)
  if (task === undefined) {
    throw new Error('no task')
  }
  return task
}

interface Matched {
  source: string
  toolName: string
  ruleContent?: string
}

const options = (matchedAskRule?: Matched) => ({
  signal: new AbortController().signal,
  toolUseID: `toolu_${randomUUID().slice(0, 8)}`,
  requestId: 'req_holds',
  suggestions: [],
  ...(matchedAskRule === undefined ? {} : { matchedAskRule }),
})
const claudeAsk = async (task: Task, tool: string, input: Record<string, unknown>, matched?: Matched) =>
  (await canUseToolFor(task.id, new AbortController().signal)(tool, input, options(matched))).result
const shell = (command: string): ToolCall => ({
  callId: `call-${randomUUID().slice(0, 8)}`,
  kind: 'shell',
  name: 'Bash',
  input: { command },
  shell: { action: 'run', command },
})
const userAllows = async () =>
  (
    await sql<{ calls: number }[]>`SELECT coalesce(sum(calls), 0)::int AS calls FROM policy_shadow
    WHERE runtime = 'user-allow'`
  )[0]?.calls ?? 0

async function waiting(task: Task, command: string) {
  const answer = askCodexUser(task.id, { tool: 'shell', input: { command }, reason: null, review: false }, signals())
  await vi.waitFor(async () => {
    expect(await permissionRequests.pending(task.id)).toHaveLength(1)
  })
  return { answer }
}

beforeEach(async () => {
  await codexSettings.set({ ...(await codexSettings.get()), evaluator_decides: false })
})

afterEach(async () => {
  await setAway({ on: false, mode: 'hold' })
})

describe('Away in Flow, what it still holds', () => {
  it('holds an edit a lasting built-in Ask guards, and allows an ordinary edit', async () => {
    const task = await newTask()
    await setAway({ on: true, mode: 'flow' })
    const settings = { file_path: path.join(task.cwd, '.claude', 'settings.json'), content: '{}' }
    expect(await claudeAsk(task, 'Write', settings)).toEqual({ behavior: 'deny', message: AWAY })
    const told = { source: 'session', toolName: 'Edit', ruleContent: '//**/.mcp.json' }
    const mcp = { file_path: path.join(task.cwd, '.mcp.json'), old_string: 'a', new_string: 'b' }
    expect(await claudeAsk(task, 'Edit', mcp, told)).toEqual({ behavior: 'deny', message: AWAY })
    const profile = { file_path: path.join(os.homedir(), '.bashrc'), content: 'echo hi' }
    expect(await claudeAsk(task, 'Write', profile)).toMatchObject({ behavior: 'deny' })
    const plain = { file_path: path.join(task.cwd, 'app.ts'), content: 'export {}' }
    expect(await claudeAsk(task, 'Write', plain)).toMatchObject({ behavior: 'allow' })
  })

  it("still refuses a read of Seti's credentials and a guarded command", async () => {
    const task = await newTask('codex')
    await setAway({ on: true, mode: 'flow' })
    const credentials = path.join(process.env.SETI_HOME ?? path.join(os.homedir(), '.seti'), 'credentials')
    expect((await decideCodexCall(task.id, shell(`cat ${credentials}`), new AbortController().signal)).allow).toBe(
      false,
    )
    expect((await decideCodexCall(task.id, shell('pkill node'), new AbortController().signal)).allow).toBe(false)
    expect((await listAcks(task.id)).acks).toEqual([])
  })

  it('leaves plan mode on a plan it approves, as the user approval does', async () => {
    const task = await newTask()
    await setAway({ on: true, mode: 'flow' })
    const result = await claudeAsk(task, 'ExitPlanMode', { plan: 'Ship it' })
    expect(result).toMatchObject({ behavior: 'allow', updatedPermissions: [{ type: 'setMode' }] })
  })

  it('never counts its allows as the user answer in the shadow, rule offers or friction', async () => {
    const task = await newTask('codex')
    const before = await userAllows()
    await setAway({ on: true, mode: 'flow' })
    expect((await decideCodexCall(task.id, shell('make release'), new AbortController().signal)).allow).toBe(true)
    await setAway({ on: false })
    const left = await waiting(task, 'make tag')
    await setAway({ on: true, mode: 'flow' })
    expect(await left.answer).toMatchObject({ allow: true, away: true })
    const [row] = await sql<{ state: string; away_allowed: boolean }[]>`SELECT state, away_allowed
      FROM permission_request WHERE task_id = ${task.id}`
    expect(row).toEqual({ state: 'allowed', away_allowed: true })
    expect(await frictionStore.requests(task.id, '1970-01-01T00:00:00.000Z')).toEqual([])
    expect(await userAllows()).toBe(before)
    await auditEvents.settled()
    expect(await auditEvents.latest('task.away_allowed')).toMatchObject({ subject_id: task.id })
  })

  it('denies at turn-on what is too old, what a restart left, and what its stakes hold', async () => {
    const task = await newTask('codex')
    const old = await waiting(task, 'make old')
    const hour = new Date(Date.now() - 2 * 3_600_000).toISOString()
    await sql`UPDATE permission_request SET created_at = ${hour} WHERE task_id = ${task.id}`
    await setAway({ on: true, mode: 'flow' })
    expect(await old.answer).toMatchObject({ allow: false, message: AWAY })
    await setAway({ on: false })

    const ask = { tool: 'GitHub', input: { request: 'POST /repos/acme/web/keys' }, reason: null, review: false }
    const guarded = askCodexUser(task.id, { ...ask, stakes: ['access'] }, signals())
    await vi.waitFor(async () => {
      expect(await permissionRequests.pending(task.id)).toHaveLength(1)
    })
    await setAway({ on: true, mode: 'flow' })
    expect(await guarded).toMatchObject({ allow: false, message: AWAY })
    await setAway({ on: false })

    const input = { command: 'make release' }
    const late = await permissionRequests.open({
      id: randomUUID(),
      task_id: task.id,
      tool_name: 'Bash',
      kind: 'tool',
      summary: 'make release',
      input: JSON.stringify(input),
      reason: null,
      suggestions: [],
      editable: false,
      input_hash: callHash('Bash', input),
      timeout_minutes: 60,
    })
    await keepLeftoverRequests()
    await setAway({ on: true, mode: 'flow' })
    expect((await permissionRequests.get(late.id))?.state).toBe('denied')
  })
})
