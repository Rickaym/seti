import { randomUUID } from 'node:crypto'
import { auditQuery, DEFAULT_PROFILE_ID, type Task } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { asAgent } from './access.js'
import { createApp } from './app.js'
import { tasks } from './db.js'
import { nodeLink } from './node-link.js'
import { redactKnownValues, scrubRelayedResult, scrubsOutput } from './output-scrub-task.js'
import { githubTokens } from './secrets.js'
import { auditEvents } from './store/audit.js'
import { updateTask } from './task-actions.js'
import { noteServedValues } from './task-secret-values.js'
import { userApi } from './test-api.js'
import { EA_AUTH, USER_AUTH } from './test-auth.js'
import './runner.js'

/** Fake credentials are assembled at run time, so secret scanners do not flag this file. */
const fake = (...parts: string[]) => parts.join('')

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

  it('refuses the EA and agents, on or off', async () => {
    const task = await newTask()
    expect((await patch(task.id, { scrub_output: true }, EA_AUTH)).status).toBe(403)
    await expect(asAgent(task, async () => updateTask(task.id, { scrub_output: true }))).rejects.toThrow(
      "Agents cannot turn an agent's Scrub output on or off",
    )
    expect(await scrubsOutput(task.id)).toBe(false)
    await patch(task.id, { scrub_output: true }, USER_AUTH)
    expect((await patch(task.id, { scrub_output: false }, EA_AUTH)).status).toBe(403)
    expect(await scrubsOutput(task.id)).toBe(true)
  })
})

describe('output.scrub and relayed results', () => {
  const served = fake('ASIA', 'POIUYTREWQ', 'LKJHGF')
  const githubToken = fake('0f1e2d3c', '4b5a6978'.repeat(4))
  const minted = fake('mint-', 'q7W8e9R0t1Y2u3I4')

  it('passes output through unchanged while the switch is off', async () => {
    const task = await newTask()
    noteServedValues(task.id, [{ value: minted, kind: 'crm token' }])
    const texts = [`token ${minted}`, `aws ${served}`]
    expect(await nodeLink.ask(task.id, 'output.scrub', { texts })).toEqual({ texts, findings: [] })
    const result = { content: [{ type: 'text', text: `token ${minted}` }] }
    expect(await scrubRelayedResult(task.id, result)).toBe(result)
  })

  it('hides shapes, stored tokens and served values once the user turns it on', async () => {
    const task = await newTask()
    await githubTokens(DEFAULT_PROFILE_ID).setDefault(githubToken)
    noteServedValues(task.id, [{ value: minted, kind: 'crm token' }])
    await patch(task.id, { scrub_output: true }, USER_AUTH)
    const answer = await nodeLink.ask(task.id, 'output.scrub', {
      texts: [`token ${minted}`, `aws ${served}`, `gh ${githubToken}`, 'plain'],
    })
    expect(answer.texts).toEqual([
      'token [hidden by Seti: crm token]',
      'aws [hidden by Seti: AWS access key]',
      'gh [hidden by Seti: GitHub token]',
      'plain',
    ])
    expect(answer.findings).toEqual(
      expect.arrayContaining([
        { kind: 'crm token', count: 1 },
        { kind: 'AWS access key', count: 1 },
      ]),
    )
    expect(JSON.stringify(answer.findings)).not.toMatch(new RegExp(`${minted}|${served}`))
    const result = { content: [{ type: 'text', text: `token ${minted}` }] }
    expect(await scrubRelayedResult(task.id, result)).toEqual({
      content: [{ type: 'text', text: 'token [hidden by Seti: crm token]' }],
    })
  })

  it('refuses texts over its caps', async () => {
    const task = await newTask()
    await expect(
      nodeLink.ask(task.id, 'output.scrub', { texts: Array.from({ length: 65 }, () => 'x') }),
    ).rejects.toThrow()
  })
})

describe('stored transcripts', () => {
  it('redact the exact values the agent reaches, whatever its switch', async () => {
    const task = await newTask()
    const value = fake('crm-', 'Ab12Cd34Ef56Gh78')
    noteServedValues(task.id, [{ value, kind: 'crm token' }])
    const payload = { type: 'user', message: { content: [{ type: 'tool_result', content: `got ${value}` }] } }
    expect(await redactKnownValues(task.id, payload)).toEqual({
      type: 'user',
      message: { content: [{ type: 'tool_result', content: 'got [redacted]' }] },
    })
    const other = await newTask()
    expect(await redactKnownValues(other.id, payload)).toBe(payload)
  })
})
