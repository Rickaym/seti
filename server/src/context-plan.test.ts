import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import type { Task } from '@seti/shared'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createApp } from './app.js'
import { contextBudget, systemAppend } from './context-plan.js'
import { sql, tasks } from './db.js'
import { taskDeniedServers } from './mcp-selection.js'
import { addEndpoint, removeEndpoint } from './model-endpoints.js'
import { hostClaudeJson } from './sandbox-mcp.js'
import { registerContextProvider } from './session-options.js'
import { listSessionTools } from './session-tools.js'
import { sessionSetiServers } from './seti-tools/server.js'
import { taskMcpChoices } from './store/mcp.js'
import { clearConnections } from './test-connections.js'

createApp()
const SERVER = `tools_${randomUUID().slice(0, 8)}`
const NAME = `small_${randomUUID().slice(0, 8)}`

async function agentOn(model: string | null): Promise<Task> {
  const id = randomUUID()
  await tasks.insert({ id, title: 'How r u', repo_id: null, cwd: '/tmp', worktree: false, pr_urls: [] })
  await sql`UPDATE task SET runtime = 'codex', requested_model = ${model}, seti_level = 'self', workers = TRUE
    WHERE id = ${id}`
  const task = await tasks.get(id)
  if (task === undefined) {
    throw new Error('not stored')
  }
  return task
}

const setiToolNames = async (task: Task) =>
  (await listSessionTools(task)).servers.find((server) => server.name === 'seti')?.tools.map((tool) => tool.name)

const hostConfig = hostClaudeJson()

beforeAll(async () => {
  fs.writeFileSync(hostConfig, JSON.stringify({ mcpServers: { [SERVER]: { command: 'node', args: ['-v'] } } }))
  const base = { base_url: 'https://llm.onprem.example/v1', model: 'gemma', key: 'k', images: false }
  await addEndpoint({ name: NAME, ...base, context_k: 64 })
})

afterAll(async () => {
  await removeEndpoint(NAME)
  fs.rmSync(hostConfig, { force: true })
  await clearConnections()
})

describe('an agent on a custom model with a 64k window', () => {
  it("gets Seti's lean tools, which keep its status, files, questions and requests", async () => {
    const names = await setiToolNames(await agentOn(`custom:${NAME}`))
    expect(new Set(names)).toEqual(
      new Set([
        'ask_question',
        'ask_secret',
        'get_task',
        'read_team_chat',
        'request_change',
        'send_file',
        'set_status',
        'set_working_directory',
      ]),
    )
    expect(names).not.toContain('list_agent_status')
    expect(names).not.toContain('await_agent')
  })

  it("names those tools in Seti's instructions and keeps the safety rules", async () => {
    const text = await systemAppend((await agentOn(`custom:${NAME}`)).id)
    expect(text).toContain('Seti gives you only these seti tools: set_status')
    expect(text).toContain('ask_question')
    expect(text).toContain("Seti's house rules")
    expect(text).not.toContain('You may start workers')
  })

  it('starts the MCP servers that are on by default off, with the choice still the user', async () => {
    const task = await agentOn(`custom:${NAME}`)
    expect(await taskDeniedServers(task.id)).toContain(SERVER)
    await taskMcpChoices.set(task.id, { [SERVER]: true })
    expect(await taskDeniedServers(task.id)).not.toContain(SERVER)
  })

  it('counts its first request within the window, largest part first', async () => {
    const budget = await contextBudget(await agentOn(`custom:${NAME}`))
    expect(budget.window).toBe(64_000)
    expect(budget.note).toBeNull()
    const tokens = budget.parts.map((part) => part.tokens)
    expect(tokens).toEqual(tokens.toSorted((a, b) => b - a))
    expect(tokens.reduce((sum, n) => sum + n, 0)).toBeLessThan(64_000 * 0.8)
  })
})

describe('an agent on a built-in model', () => {
  it('keeps every seti tool and the servers on by default', async () => {
    const task = await agentOn(null)
    expect((await setiToolNames(task))?.length).toBeGreaterThan(20)
    expect(await taskDeniedServers(task.id)).not.toContain(SERVER)
    expect((await contextBudget(task)).window).toBeNull()
  })

  it("gets its tools without building Seti's instructions again", async () => {
    const task = await agentOn(null)
    let built = 0
    registerContextProvider((taskId) => {
      built += taskId === task.id ? 1 : 0
      return null
    })
    await sessionSetiServers(task)
    expect(built).toBe(0)
    await systemAppend(task.id)
    expect(built).toBe(1)
  })
})
