import { randomUUID } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import { createApp } from '../app.js'
import { tasks } from '../db.js'
import { setPlannerModel } from '../planner.js'
import { waitIdle } from '../wait-idle.js'
import { setiToolNamed } from './catalog.js'
import { callSetiTool } from './server.js'

const sdk = await vi.hoisted(async () => {
  const fakes = await import('../fake-sdk.js')
  const fake = new fakes.FakeSdk(async function* () {
    await Promise.resolve()
    yield fakes.fakeMessage('system', {
      subtype: 'init',
      session_id: 'worker',
      model: 'haiku',
      permissionMode: 'default',
    })
    yield fakes.fakeResult()
  })
  return { fake, query: fake.query }
})

vi.mock('@anthropic-ai/claude-agent-sdk', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  query: sdk.query,
}))

createApp()

describe('a start by a lead at Workers', () => {
  it('starts a worker in its workspace, sandboxed, on its credential and at Self', async () => {
    const id = randomUUID()
    await tasks.insert({ id, title: 'Lead', repo_id: null, cwd: '/tmp', worktree: false, pr_urls: [] })
    await tasks.setSetiControl(id, 'workers')
    setPlannerModel(async () => Promise.resolve({ title: 'Worker' }))
    const tool = setiToolNamed('start_task')
    const args = { prompt: 'look around', workspace: 'another one' }
    const result = await callSetiTool(tool, id, args)
    const text = result.content.map((block) => block.text).join('')
    expect(result).not.toHaveProperty('isError')
    const { id: workerId } = JSON.parse(text) as { id: string }
    await waitIdle(workerId)
    const lead = await tasks.get(id)
    expect(await tasks.get(workerId)).toMatchObject({
      delegated_by: id,
      sandbox: true,
      seti_control: 'self',
      profile_id: lead?.profile_id,
      workspace_id: lead?.workspace_id,
    })
  })
})
