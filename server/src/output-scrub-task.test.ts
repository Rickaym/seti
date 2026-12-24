import { randomUUID } from 'node:crypto'
import { auditQuery, DEFAULT_PROFILE_ID, type AskFrame, type Task } from '@seti/shared'
import { describe, expect, it, vi } from 'vitest'
import { asAgent, asMod } from './access.js'
import { createApp } from './app.js'
import { sql, tasks } from './db.js'
import { AskLedger } from './node-inbox.js'
import { nodeLink } from './node-link.js'
import { inheritOutputScrub, redactImportedHistory, scrubRelayedResult, scrubsOutput } from './output-scrub-task.js'
import './runner.js'
import { githubTokens } from './secrets.js'
import { mirrorClosed, mirrorSession } from './session-mirror.js'
import { proposedChange } from './seti-commands/propose.js'
import { runAccess } from './seti-commands/run-access.js'
import { auditEvents } from './store/audit.js'
import { updateTask } from './task-actions.js'
import { noteServedValues, taskValueMatcher } from './task-secret-values.js'
import type * as SecretValues from './task-secret-values.js'
import { userApi } from './test-api.js'
import { EA_AUTH, USER_AUTH } from './test-auth.js'

vi.mock('./task-secret-values.js', async (original) => {
  const real = await original<typeof SecretValues>()
  return { ...real, taskValueMatcher: vi.fn(real.taskValueMatcher) }
})

/** Fake credentials are assembled at run time, so secret scanners do not flag this file. */
const fake = (...parts: string[]) => parts.join('')

const SECRET = '[hidden by Seti: secret]'
const app = createApp()
const api = userApi(app)
const patch = async (id: string, body: unknown, auth: Record<string, string>) =>
  api.sendRaw('PATCH', `/tasks/${id}`, body, auth)

async function newTask(): Promise<Task> {
  const id = randomUUID()
  await tasks.insert({ id, title: `Scrub ${id.slice(0, 8)}`, repo_id: null, cwd: '/tmp', worktree: false, pr_urls: [] })
  const task = await tasks.get(id)
  if (!task) {
    throw new Error('task was not stored')
  }
  return task
}

const OPEN = { open: true, running: false, accepting: true, autoQueued: false, background: 0 }

async function hostedTask(): Promise<Task> {
  const task = await newTask()
  mirrorSession(task.id, { type: 'session.changed', ...OPEN })
  return task
}

describe('the Scrub output switch', () => {
  it('starts off, and only the user turns it on, audited without a value', async () => {
    const task = await newTask()
    expect(await scrubsOutput(task.id)).toBe(false)
    expect((await api.sendOk<{ scrub_output: boolean }>('GET', `/tasks/${task.id}/access`)).scrub_output).toBe(false)
    expect((await patch(task.id, { scrub_output: true }, USER_AUTH)).status).toBe(200)
    expect(await scrubsOutput(task.id)).toBe(true)
    expect((await api.sendOk<{ scrub_output: boolean }>('GET', `/tasks/${task.id}/access`)).scrub_output).toBe(true)
    const [event] = (await auditEvents.page(auditQuery.parse({ kind: 'task.access_changed', limit: 1 }))).events
    expect(event?.summary).toBe(`Turned Scrub output on for task "${task.title}"`)
    expect((await patch(task.id, { scrub_output: false }, USER_AUTH)).status).toBe(200)
    expect(await scrubsOutput(task.id)).toBe(false)
  })

  it('refuses the EA, agents, mods and the command line, on or off', async () => {
    const task = await newTask()
    expect((await patch(task.id, { scrub_output: true }, EA_AUTH)).status).toBe(403)
    await expect(asAgent(task, async () => updateTask(task.id, { scrub_output: true }))).rejects.toThrow(
      "Agents cannot turn an agent's Scrub output on or off",
    )
    const mod = { id: 'helper', grants: ['tasks.manage' as const] }
    await expect(asMod(mod, async () => updateTask(task.id, { scrub_output: true }))).rejects.toMatchObject({
      status: 403,
    })
    await expect(asAgent(task, async () => proposedChange(task, '/seti:access scrub on'))).rejects.toMatchObject({
      status: 400,
    })
    await expect(runAccess(task, ['scrub', 'on'])).rejects.toMatchObject({ status: 400 })
    expect(await scrubsOutput(task.id)).toBe(false)
    await patch(task.id, { scrub_output: true }, USER_AUTH)
    expect((await patch(task.id, { scrub_output: false }, EA_AUTH)).status).toBe(403)
    expect(await scrubsOutput(task.id)).toBe(true)
  })

  it('carries over to a worker the agent starts', async () => {
    const lead = await newTask()
    const plain = await newTask()
    const worker = await newTask()
    await patch(lead.id, { scrub_output: true }, USER_AUTH)
    await inheritOutputScrub(worker.id, lead.id)
    await inheritOutputScrub(plain.id, null)
    expect(await scrubsOutput(worker.id)).toBe(true)
    expect(await scrubsOutput(plain.id)).toBe(false)
  })
})

describe('output.scrub and relayed results', () => {
  const served = fake('ASIA', 'POIUYTREWQ', 'LKJHGF')
  const githubToken = fake('0f1e2d3c', '4b5a6978'.repeat(4))
  const minted = fake('mint-', 'q7W8e9R0t1Y2u3I4')

  it('passes output through unchanged while the switch is off', async () => {
    const task = await hostedTask()
    noteServedValues(task.id, [minted])
    const texts = [`token ${minted}`, `aws ${served}`]
    expect(await nodeLink.ask(task.id, 'output.scrub', { texts })).toEqual({ texts, findings: [] })
    const result = { content: [{ type: 'text', text: `token ${minted}` }] }
    expect(await scrubRelayedResult(task.id, result)).toBe(result)
  })

  it('hides served values, stored tokens and shapes once the user turns it on', async () => {
    const task = await hostedTask()
    await githubTokens(DEFAULT_PROFILE_ID).setDefault(githubToken)
    noteServedValues(task.id, [minted])
    await patch(task.id, { scrub_output: true }, USER_AUTH)
    const answer = await nodeLink.ask(task.id, 'output.scrub', {
      texts: [`token ${minted}`, `aws ${served}`, `gh ${githubToken}`, 'plain'],
    })
    expect(answer.texts).toEqual([`token ${SECRET}`, 'aws [hidden by Seti: AWS access key]', `gh ${SECRET}`, 'plain'])
    expect(answer.findings).toEqual(
      expect.arrayContaining([
        { kind: 'secret', count: 2 },
        { kind: 'AWS access key', count: 1 },
      ]),
    )
    expect(JSON.stringify(answer.findings)).not.toMatch(new RegExp(`${minted}|${served}`))
  })

  it('answers only for an agent whose session the node has open', async () => {
    const task = await newTask()
    await expect(nodeLink.ask(task.id, 'output.scrub', { texts: ['x'] })).rejects.toThrow(
      'This agent has no session open on this node',
    )
    mirrorSession(task.id, { type: 'session.changed', ...OPEN })
    expect(await nodeLink.ask(task.id, 'output.scrub', { texts: ['x'] })).toEqual({ texts: ['x'], findings: [] })
    mirrorClosed(task.id)
    await expect(nodeLink.ask(task.id, 'output.scrub', { texts: ['x'] })).rejects.toThrow()
  })

  it('refuses texts over its caps', async () => {
    const task = await hostedTask()
    await expect(
      nodeLink.ask(task.id, 'output.scrub', { texts: Array.from({ length: 65 }, () => 'x') }),
    ).rejects.toThrow()
  })

  it('keeps no answer once sent, so a retry asks again', async () => {
    const answer = vi.fn(async () => Promise.resolve({ texts: ['x'], findings: [] }))
    const ledger = new AskLedger(answer)
    const frame: AskFrame = { type: 'ask', id: randomUUID(), agent: 'a', ask: 'output.scrub', body: { texts: ['x'] } }
    await ledger.receive(frame)
    await ledger.receive(frame)
    expect(answer).toHaveBeenCalledTimes(2)
    const kept: AskFrame = { ...frame, id: randomUUID(), ask: 'tools.list', body: {} }
    await ledger.receive(kept)
    await ledger.receive(kept)
    expect(answer).toHaveBeenCalledTimes(3)
  })
})

const storedPayloads = async (taskId: string) =>
  (await sql<{ payload: string }[]>`SELECT payload FROM task_message WHERE task_id = ${taskId} ORDER BY id`).map(
    (row) => row.payload,
  )

describe('stored transcripts', () => {
  const value = fake('crm-', 'Ab12Cd34Ef56Gh78')
  const reply = (text: string) => ({
    type: 'assistant',
    parent_tool_use_id: null,
    message: { content: [{ type: 'text', text }] },
  })

  it('redact the exact values the agent reaches from what its runtime reports, whatever its switch', async () => {
    const task = await newTask()
    noteServedValues(task.id, [value])
    await nodeLink.journal(task.id, { type: 'message', runtime: 'claude', payload: reply(`got ${value}`) })
    const [stored] = await storedPayloads(task.id)
    expect(stored).toContain('got [redacted]')
    expect(stored).not.toContain(value)
  })

  it('are still stored, with shape redaction, when the values cannot be read', async () => {
    const task = await newTask()
    const token = fake('ghp_', 'Zx9Yw8Vu7T'.repeat(4))
    vi.mocked(taskValueMatcher).mockRejectedValueOnce(new Error('the secret store is unreadable'))
    await nodeLink.journal(task.id, { type: 'message', runtime: 'claude', payload: reply(`token ${token}`) })
    const [stored] = await storedPayloads(task.id)
    expect(stored).toContain('token [redacted]')
  })

  it('redact imported history with the values of the credential it lands in', async () => {
    const imported = fake('9a8b7c6d', '5e4f3a2b'.repeat(4))
    await githubTokens(DEFAULT_PROFILE_ID).setDefault(imported)
    const history = [{ body: { kind: 'prompt', payload: { text: `use ${imported}` } } as const, at: null }]
    const [row] = await redactImportedHistory(DEFAULT_PROFILE_ID, history)
    expect(row?.body.payload).toEqual({ text: 'use [redacted]' })
  })
})
