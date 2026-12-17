import fs from 'node:fs'
import type { ShellResult, Task, TaskEvent } from '@seti/shared'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp } from './app.js'
import { probeEnv } from './capabilities.js'
import { tasks } from './db.js'
import { taskLauncher } from './launch-plan.js'
import { endSession, runTurn, subscribe } from './runner.js'
import { agentEnv } from './session-options.js'
import { runShell } from './shell.js'
import { waitIdle } from './wait-idle.js'

const scratch = await vi.hoisted(async () => {
  const { mkdtempSync, realpathSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const nodePath = await import('node:path')
  const root = realpathSync(mkdtempSync(nodePath.join(tmpdir(), 'seti-host-env-test-')))
  process.env.SETI_HOME = nodePath.join(root, 'seti')
  process.env.SETI_CLAUDE_HOME = nodePath.join(root, 'claude')
  return root
})

const sdk = await vi.hoisted(async () => {
  const { FakeSdk, fakeResult } = await import('./fake-sdk.js')
  return new FakeSdk(async function* () {
    yield await Promise.resolve(fakeResult())
  })
})

vi.mock('@anthropic-ai/claude-agent-sdk', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  query: sdk.query,
}))

createApp()

/** Settings and secrets of Seti's own environment, as `seti.env` and systemd hand them over. */
const SETI_OWN = {
  SETI_REDIS_URL: 'redis://cache.invalid:6379',
  SETI_CREDENTIALS_DIR: '/nowhere/credentials',
  SETI_DEV_CREDENTIALS_DIR: '/nowhere/dev-credentials',
  SETI_EA_URL: 'http://127.0.0.1:9',
  SETI_EA_ENV: '/nowhere/ea.env',
  SETI_BACKUP_PUBLIC_KEY: 'age1notakey',
  SETI_ACCESS_AUD: 'not-an-audience',
  SETI_PUBLIC_URL: 'https://seti.invalid',
  CREDENTIALS_DIRECTORY: '/nowhere/run-credentials',
  OPENAI_API_KEY: 'sk-not-a-key',
  ANTHROPIC_API_KEY: 'sk-ant-not-a-key',
  ACME_DEPLOY_TOKEN: 'not-a-token',
}

/** The test run's own Seti settings, already in the environment, which must stay out as well. */
const CHECKED = new Set([...Object.keys(SETI_OWN), 'SETI_DATABASE_URL', 'SETI_HOME', 'SETI_CLAUDE_HOME', 'NODE_ENV'])

/** Variables Seti sets for an agent itself, which are not taken from its own environment. */
const SET_FOR_AGENT = new Set(['SETI_TASK_ID', 'SETI_MEMORY_CAP_MB', 'SETI_WORKSPACE'])

/** Every Seti-owned name and every SETI_ name Seti did not set for the agent, found in `names`. */
const leaked = (names: Iterable<string>) =>
  [...names].filter((name) => CHECKED.has(name) || (name.startsWith('SETI_') && !SET_FOR_AGENT.has(name)))

beforeEach(() => {
  for (const [name, value] of Object.entries(SETI_OWN)) {
    vi.stubEnv(name, value)
  }
  vi.stubEnv('LC_TIME', 'C.UTF-8')
  vi.stubEnv('CLAUDE_CONFIG_DIR', `${scratch}/claude`)
})

afterEach(() => {
  vi.unstubAllEnvs()
})

afterAll(() => {
  fs.rmSync(scratch, { recursive: true, force: true })
})

describe('agentEnv', () => {
  it('runs where the test run sets Seti settings of its own', () => {
    expect(Object.keys(process.env)).toEqual(expect.arrayContaining([...CHECKED]))
  })

  it("passes the account, its locale and Claude's config, and none of Seti's settings", () => {
    const env = agentEnv(null)
    expect(leaked(Object.keys(env))).toEqual([])
    expect(Object.keys(env)).toEqual(expect.arrayContaining(['PATH', 'HOME', 'LC_TIME', 'CLAUDE_CONFIG_DIR']))
    expect(env.HOME).toBe(process.env.HOME)
  })
})

describe("Claude Code on the host: Seti's own helpers and agents outside the sandbox", () => {
  /** Claude Code's own settings an install may give in the service's environment. */
  const RUNTIME = {
    CLAUDE_CODE_OAUTH_TOKEN: 'sk-ant-oat-not-a-token',
    HTTPS_PROXY: 'https://proxy.invalid:3128',
    NO_PROXY: 'localhost',
    NODE_EXTRA_CA_CERTS: '/nowhere/ca.pem',
    CLAUDE_CODE_USE_BEDROCK: '1',
    AWS_REGION: 'eu-central-1',
  }

  beforeEach(() => {
    for (const [name, value] of Object.entries(RUNTIME)) {
      vi.stubEnv(name, value)
    }
    vi.stubEnv('ANTHROPIC_AUTH_TOKEN', 'not-a-gateway-token')
    vi.stubEnv('AWS_SECRET_ACCESS_KEY', 'not-a-secret')
  })

  it("keep Claude Code's login, proxy and model settings, and none of Seti's settings or held logins", () => {
    for (const env of [probeEnv(), agentEnv(null)]) {
      expect(leaked(Object.keys(env))).toEqual([])
      expect(Object.keys(env)).toEqual(expect.arrayContaining(['PATH', 'HOME', 'LC_TIME', 'CLAUDE_CONFIG_DIR']))
      expect(env).toMatchObject(RUNTIME)
      for (const held of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'AWS_SECRET_ACCESS_KEY', 'OPENAI_API_KEY']) {
        expect(env[held]).toBeUndefined()
      }
    }
  })

  it("turn Claude Code's telemetry and error reports off unless the service's environment turns them on", () => {
    expect(probeEnv()).toMatchObject({ DISABLE_TELEMETRY: '1', DISABLE_ERROR_REPORTING: '1' })
    vi.stubEnv('DISABLE_TELEMETRY', '0')
    vi.stubEnv('DISABLE_ERROR_REPORTING', 'yes')
    for (const env of [probeEnv(), agentEnv(null)]) {
      expect(env.DISABLE_TELEMETRY).toBeUndefined()
      expect(env.DISABLE_ERROR_REPORTING).toBe('yes')
    }
  })
})

describe('an agent outside the sandbox', () => {
  let task: Task

  beforeAll(async () => {
    const id = 'host-env-agent'
    await tasks.insert({ id, title: 'Host env', repo_id: null, cwd: scratch, worktree: false, pr_urls: [] })
    await tasks.setSandbox(id, false)
    const stored = await tasks.get(id)
    if (stored === undefined) {
      throw new Error('Task was not stored')
    }
    task = stored
  })

  afterAll(async () => {
    await endSession(task.id)
  })

  it("starts its runtime with the account's home and none of Seti's settings, and the turn ends", async () => {
    await runTurn(task.id, 'hello')
    await waitIdle(task.id)
    const env = sdk.last?.options.env ?? {}
    expect(leaked(Object.keys(env))).toEqual([])
    expect(env).toMatchObject({ SETI_TASK_ID: task.id, HOME: process.env.HOME, DISABLE_TELEMETRY: '1' })
    expect(Object.keys(env)).toEqual(expect.arrayContaining(['PATH', 'CLAUDE_CONFIG_DIR']))
    expect((await tasks.get(task.id))?.status).not.toBe('failed')
  })

  it("gives its side question and rewind helper none of Seti's settings either", async () => {
    for (const [kind, connections] of [
      ['side_chat', true],
      ['agent', false],
    ] as const) {
      const launcher = await taskLauncher(task, kind, connections)
      expect(launcher.sandboxed).toBe(false)
      expect(leaked(Object.keys(launcher.env))).toEqual([])
    }
  })

  it("runs its ! commands with none of Seti's settings", async () => {
    const done = new Promise<ShellResult>((resolve) => {
      const stop = subscribe(task.id, (event: TaskEvent) => {
        if (event.type === 'message' && event.row.kind === 'shell') {
          stop()
          resolve(event.row.payload)
        }
      })
    })
    await runShell(task, 'compgen -e')
    const result = await done
    expect(result.exit_code).toBe(0)
    const names = result.stdout.split('\n').filter((name) => name !== '')
    expect(leaked(names)).toEqual([])
    expect(names).toEqual(expect.arrayContaining(['PATH', 'HOME', 'LC_TIME']))
  })
})
