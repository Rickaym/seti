import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { CODEX_SETTINGS_DEFAULTS, type Task } from '@seti/shared'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { createApp } from './app.js'
import { sweepCodex } from './codex-install.js'
import { CODEX_ROOT } from './config.js'
import { sql, tasks } from './db.js'
import { addEndpoint, removeEndpoint } from './model-endpoints.js'
import { answerPermission } from './permission-rules.js'
import { endSession, runTurn } from './session-control.js'
import { isRunning } from './session-mirror.js'
import { codexSettings } from './store/codex-settings.js'
import { permissionRequests } from './store/permissions.js'
import { routeEgressForTests } from './task-proxy.js'
import { codexModelHost, type CodexModelHost } from './test-codex-model.js'
import { proofRuns } from './test-codex-proof-suite.js'
import { installFrom } from './test-codex-proof.js'

const HOST = 'llm.onprem.test'
const MODEL = 'gemma-test'
const TURN_MS = 90_000

const pause = async (ms: number) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms)
  })

/** Allows every call the agent asks about until its turn ends. */
async function untilIdle(task: Task): Promise<void> {
  const deadline = Date.now() + TURN_MS
  await pause(200)
  while (isRunning(task.id)) {
    if (Date.now() > deadline) {
      throw new Error('The Codex turn did not end')
    }
    for (const request of await permissionRequests.pending(task.id)) {
      await answerPermission(task, request.id, { decision: 'allow' })
    }
    await pause(200)
  }
}

async function codexAgent(scratch: string, model: string): Promise<Task> {
  const id = randomUUID()
  const cwd = fs.mkdtempSync(path.join(scratch, 'agent-'))
  await tasks.insert({ id, title: `Endpoint ${id.slice(0, 8)}`, repo_id: null, cwd, worktree: false, pr_urls: [] })
  await sql`UPDATE task SET runtime = 'codex', requested_model = ${model}, seti_level = 'full' WHERE id = ${id}`
  const task = await tasks.get(id)
  if (task === undefined) {
    throw new Error('The agent was not stored')
  }
  return task
}

describe.skipIf(!proofRuns())("a Codex agent on a custom endpoint, in Seti's sandbox", () => {
  const binary = process.env.SETI_CODEX_BIN ?? ''
  const key = `endpoint-${randomUUID()}`
  let scratch = ''
  let model: CodexModelHost
  let task: Task

  beforeAll(async () => {
    createApp()
    scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'seti-codex-endpoint-'))
    model = codexModelHost(HOST)
    routeEgressForTests(await model.start(scratch))
    await codexSettings.set({ ...CODEX_SETTINGS_DEFAULTS, enabled: true, evaluator_decides: false })
    await installFrom(scratch, binary)
    const base = { base_url: `https://${HOST}/v1`, model: MODEL, key, context_k: 64, images: false }
    await addEndpoint({ name: 'onprem', ...base })
    task = await codexAgent(scratch, 'custom:onprem')
  }, 60_000)

  afterAll(async () => {
    await endSession(task.id)
    routeEgressForTests(null)
    model.close()
    await removeEndpoint('onprem')
    await codexSettings.set(CODEX_SETTINGS_DEFAULTS)
    await vi.waitFor(async () => {
      await sweepCodex()
      expect(fs.readdirSync(CODEX_ROOT)).toEqual([])
    })
    fs.rmSync(scratch, { recursive: true, force: true })
  })

  it('sends its model calls to the endpoint with the key the proxy adds, and holds no key', async () => {
    model.play([[{ call: { tool: 'sh', args: { cmd: 'env > env.txt' } } }, { say: 'done' }]])
    await runTurn(task.id, 'go')
    await untilIdle(task)
    expect(model.told()).toContain(`"model":"${MODEL}"`)
    expect(new Set(model.authorizations)).toEqual(new Set([`Bearer ${key}`]))
    expect(new Set(model.dialled)).toEqual(new Set([HOST]))
    expect(model.refused).toEqual([])
    const env = fs.readFileSync(path.join(task.cwd, 'env.txt'), 'utf8')
    expect(env).not.toContain(key)
    expect(env).toMatch(/^SETI_MODEL_KEY=\S+$/m)
  }, 120_000)
})
