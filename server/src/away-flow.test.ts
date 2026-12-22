import { randomUUID } from 'node:crypto'
import { DEFAULT_AWAY_MESSAGE, type AwayState, type ChangeRequest, type Task, type ToolCall } from '@seti/shared'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { asAgent } from './access.js'
import { createApp } from './app.js'
import { answerAway } from './away-answers.js'
import { setAway } from './away.js'
import { decideCodexCall } from './codex-decide.js'
import { sql, tasks } from './db.js'
import { askCodexUser } from './permission-requests.js'
import { askQuestions } from './questions.js'
import { listAcks } from './request-acks.js'
import { REQUEST_TOOLS } from './seti-tools/requests.js'
import { callSetiTool } from './seti-tools/server.js'
import { auditEvents } from './store/audit.js'
import { changeRequests } from './store/change-requests.js'
import { permissionRequests, permissionRules } from './store/permissions.js'
import { userApi } from './test-api.js'
import { EA_AUTH } from './test-auth.js'

const app = createApp()
const { sendRaw } = userApi(app)
const [requestChange] = REQUEST_TOOLS
const AWAY = `[Away] ${DEFAULT_AWAY_MESSAGE}`
const ALLOWED = '[Away] Allowed once while the user is away.'

async function newTask(): Promise<Task> {
  const id = `flow-${randomUUID().slice(0, 8)}`
  await tasks.insert({ id, title: id, repo_id: null, cwd: '/tmp', worktree: false, pr_urls: [] })
  await sql`UPDATE task SET runtime = 'codex' WHERE id = ${id}`
  const task = await tasks.get(id)
  if (task === undefined) {
    throw new Error('no task')
  }
  return task
}

const flowOn = async () => setAway({ on: true, mode: 'flow' })
const signals = () => [new AbortController().signal]
const shellAsk = (command: string) => ({ tool: 'shell', input: { command }, reason: null, review: false })
const shell = (command: string): ToolCall => ({
  callId: `call-${command}`,
  kind: 'shell',
  name: 'Bash',
  input: { command },
  shell: { action: 'run', command },
})

async function put(body: object, auth: Record<string, string>): Promise<number> {
  return (await sendRaw('PUT', '/notifications/away', body, auth)).status
}

afterEach(async () => {
  await setAway({ on: false, mode: 'hold' })
})

describe('Away in Flow', () => {
  it('allows a push once in the user place, audited as Seti and left in Missed', async () => {
    const task = await newTask()
    await flowOn()
    expect(await askCodexUser(task.id, shellAsk('git push origin main'), signals())).toEqual({
      allow: true,
      away: true,
    })
    expect(await permissionRequests.pending(task.id)).toEqual([])
    expect((await listAcks(task.id)).acks).toMatchObject([
      { reason: 'away', outcome: 'allowed', what: 'shell: git push origin main' },
    ])
    await auditEvents.settled()
    expect(await auditEvents.latest('task.away_allowed')).toMatchObject({
      actor: 'system',
      subject_id: task.id,
      detail: { mode: 'flow', reason: 'away' },
    })
  })

  it('still refuses what a Deny rule refuses, before any request', async () => {
    const task = await newTask()
    await permissionRules.add(task.id, 'deny', 'Bash(make deploy:*)')
    await flowOn()
    const verdict = await decideCodexCall(task.id, shell('make deploy'), new AbortController().signal)
    expect(verdict.allow).toBe(false)
    expect((await listAcks(task.id)).acks).toEqual([])
  })

  it('still shelves a change request and answers a question with the away words', async () => {
    const task = await newTask()
    await flowOn()
    if (requestChange === undefined) {
      throw new Error('no request_change tool')
    }
    const change = { kind: 'allow_host', host: 'fixtures.example.com' }
    const result = await callSetiTool(requestChange, task.id, { change, reason: 'The build fetches fixtures.' })
    const filed = JSON.parse(result.content.map((block) => block.text).join('')) as { request: ChangeRequest }
    expect((await changeRequests.pending(task.id)).map((request) => request.id)).toEqual([filed.request.id])
    const input = { questions: [{ question: 'Ship it?', header: 'Ship', options: [{ label: 'Yes' }] }] }
    const signal = new AbortController().signal
    const options = { signal, toolUseID: 'toolu_q', requestId: 'q', suggestions: [] }
    expect(await askQuestions(task.id, input, options, signal)).toEqual({
      behavior: 'allow',
      updatedInput: { ...input, answers: { 'Ship it?': AWAY } },
    })
  })

  it('tells the agent beside the result that the call was allowed once', async () => {
    const task = await newTask()
    const on = { since: new Date().toISOString(), message: DEFAULT_AWAY_MESSAGE, mode: 'flow' as const }
    expect(await answerAway(task.id, on, { outcome: 'allowed', key: 'flow:test', what: 'Bash: make' })).toBe(ALLOWED)
  })

  it('allows once a request that already waits when Flow turns on, and Hold denies it', async () => {
    const task = await newTask()
    const waiting = askCodexUser(task.id, shellAsk('make release'), signals())
    await vi.waitFor(async () => {
      expect(await permissionRequests.pending(task.id)).toHaveLength(1)
    })
    await flowOn()
    expect(await waiting).toEqual({ allow: true, away: true })
    expect((await permissionRequests.recent(task.id, 5)).map((request) => request.state)).toEqual(['allowed'])
    await setAway({ on: false, mode: 'hold' })
    const held = askCodexUser(task.id, shellAsk('make clean'), signals())
    await vi.waitFor(async () => {
      expect(await permissionRequests.pending(task.id)).toHaveLength(1)
    })
    await setAway({ on: true })
    expect(await held).toEqual({ allow: false, message: AWAY, dropped: false, away: true })
  })

  it('lets only the user pick Flow or turn Away on in it; the EA keeps Hold', async () => {
    expect(await put({ mode: 'flow' }, EA_AUTH)).toBe(403)
    expect(await put({ on: true, mode: 'flow' }, EA_AUTH)).toBe(403)
    expect((await setAway({ mode: 'flow' })).mode).toBe('flow')
    expect(await put({ on: true }, EA_AUTH)).toBe(403)
    const res = await sendRaw('PUT', '/notifications/away', { on: true, mode: 'hold' }, EA_AUTH)
    expect(((await res.json()) as { data: AwayState }).data).toMatchObject({ on: true, mode: 'hold' })
    const agent = { ...(await newTask()), seti_control: 'full' as const }
    await expect(asAgent(agent, async () => setAway({ mode: 'flow' }))).rejects.toThrow(/Away/)
  })
})
