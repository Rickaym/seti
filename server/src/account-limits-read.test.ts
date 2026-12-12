import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import { CLAUDE_TOKEN_ACCOUNT, connectionCreateInput, NO_LOGINS, type AccountStatus } from '@seti/shared'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { accountLimits, createLimitsGate, readFailed, refreshAccountLimits } from './account-limits-read.js'
import { claudeKey } from './account-limits.js'
import { NO_PLAN_LIMITS } from './account-usage.js'
import type * as Account from './account.js'
import { createApp } from './app.js'
import type * as ClaudeLogins from './claude-logins.js'
import { createConnection } from './connections.js'
import { messages, tasks } from './db.js'
import { credentialFindings } from './scrub.js'
import { secrets } from './secrets.js'
import { accountReadings } from './store/account-readings.js'
import { auditEvents } from './store/audit.js'
import { loginRows } from './store/claude-logins.js'
import { codexSettings } from './store/codex-settings.js'
import { userApi } from './test-api.js'
import { EA_AUTH } from './test-auth.js'

const scratch = await vi.hoisted(async () => {
  const { mkdtempSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const nodePath = await import('node:path')
  const root = mkdtempSync(nodePath.join(tmpdir(), 'seti-account-limits-'))
  process.env.SETI_HOME = nodePath.join(root, 'seti')
  process.env.SETI_CLAUDE_HOME = nodePath.join(root, 'claude')
  return root
})

const fake = vi.hoisted(() => ({
  status: null as AccountStatus | null,
  error: null as Error | null,
  host: 'acct-work/org-1',
}))

vi.mock('./account.js', async (importOriginal) => ({
  ...(await importOriginal<typeof Account>()),
  accountStatus: async () => {
    if (fake.error !== null) {
      throw fake.error
    }
    if (fake.status === null) {
      throw new Error('no fake status')
    }
    return Promise.resolve(fake.status)
  },
}))

vi.mock('./claude-logins.js', async (importOriginal) => ({
  ...(await importOriginal<typeof ClaudeLogins>()),
  hostLoginKey: () => fake.host,
}))

afterAll(() => {
  fs.rmSync(scratch, { recursive: true, force: true })
})

const OBSERVED = '2026-12-11T12:00:00.000Z'

function status(over: Partial<AccountStatus> = {}): AccountStatus {
  return {
    account: {
      email: 'ricky@work.example',
      organization: 'Work',
      subscription_type: 'max',
      token_source: null,
      api_key_source: null,
      api_provider: 'firstParty',
    },
    logins: NO_LOGINS,
    health: { state: 'ok', message: 'Using the Claude Code login of ricky@work.example (max).' },
    usage: {
      source: 'usage_api',
      observed_at: OBSERVED,
      windows: [{ key: 'five_hour', label: '5-hour', utilization: 64, resets_at: '2026-12-11T15:00:00.000Z' }],
    },
    usage_note: null,
    rate_limit_event: null,
    task_error: null,
    fetched_at: OBSERVED,
    ...over,
  }
}

describe('readFailed', () => {
  it('counts a read that should have given windows and did not, not an API key or a signed-out login', () => {
    expect(readFailed(status())).toBe(false)
    expect(readFailed(status({ usage: null, usage_note: 'Plan usage is unavailable: timed out' }))).toBe(true)
    expect(readFailed(status({ account: null, health: { state: 'error', message: 'boom' } }))).toBe(true)
    expect(readFailed(status({ usage: null, usage_note: NO_PLAN_LIMITS }))).toBe(false)
    expect(readFailed(status({ health: { state: 'logged_out', message: 'Log in' }, account: null }))).toBe(false)
    expect(readFailed(status({ health: { state: 'api_key', message: 'Key' }, usage: null, usage_note: 'x' }))).toBe(
      false,
    )
  })
})

describe('the limits gate', () => {
  it('asks once per floor and backs off after failures, doubling up to an hour', async () => {
    let now = Date.parse(OBSERVED)
    let next = status({ usage: null, usage_note: 'Plan usage is unavailable: The usage API returned 500' })
    const read = vi.fn(async (_refresh: boolean) => Promise.resolve(next))
    const gate = createLimitsGate(read, () => now)

    await gate.status(true)
    expect(read).toHaveBeenLastCalledWith(true)
    expect(gate.clock().retry_at).toBe('2026-12-11T12:05:00.000Z')

    now += 60_000
    await gate.status(true)
    expect(read).toHaveBeenLastCalledWith(false)

    now += 5 * 60_000
    await gate.status(true)
    expect(read).toHaveBeenLastCalledWith(true)
    expect(gate.clock().retry_at).toBe(new Date(now + 10 * 60_000).toISOString())

    for (let i = 0; i < 6; i += 1) {
      now += 2 * 60 * 60_000
      await gate.status(true)
    }
    expect(Date.parse(gate.clock().retry_at ?? '') - now).toBe(60 * 60_000)

    next = status()
    now += 2 * 60 * 60_000
    await gate.status(true)
    expect(gate.clock()).toEqual({ checked_at: new Date(now).toISOString(), retry_at: null })
    now += 10_000
    await gate.status(true)
    expect(read).toHaveBeenLastCalledWith(false)
  })

  it('never asks the provider for a plain read', async () => {
    const read = vi.fn(async (_refresh: boolean) => Promise.resolve(status()))
    const gate = createLimitsGate(read)
    await gate.status(false)
    await gate.status(false)
    expect(read.mock.calls).toEqual([[false], [false]])
  })
})

describe('kept readings', () => {
  it('keeps the newest reading per account', async () => {
    const windows = [{ key: 'five_hour', label: '5-hour', utilization: 10, resets_at: null }]
    await accountReadings.save({ key: 'claude:kept', windows, source: 'usage_api', read_at: OBSERVED })
    await accountReadings.save({
      key: 'claude:kept',
      windows: [{ ...windows[0], utilization: 99 }] as typeof windows,
      source: 'task_stream',
      read_at: '2026-12-10T12:00:00.000Z',
    })
    const kept = (await accountReadings.list()).find((r) => r.key === 'claude:kept')
    expect(kept).toEqual({ key: 'claude:kept', windows, source: 'usage_api', read_at: OBSERVED })
  })
})

describe('accountLimits', () => {
  const planted = (prefix: string) => `${prefix}${randomBytes(24).toString('hex')}`
  const claudeToken = planted('sk-ant-oat01-')
  const openaiKey = planted('sk-proj-')
  const echoedToken = planted('sk-ant-oat01-')
  const sandboxed = '00000000-0000-4000-8000-0000000000b1'
  const codexAgent = '00000000-0000-4000-8000-0000000000b2'
  const unsandboxed = '00000000-0000-4000-8000-0000000000b3'

  beforeEach(() => {
    fake.status = status()
    fake.error = null
    fake.host = 'acct-work/org-1'
  })

  it('reads every account once, keeps the reading, and carries no secret anywhere', async () => {
    const started = new Date().toISOString()
    const writes: string[] = []
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation((chunk: string | Uint8Array) => {
      writes.push(String(chunk))
      return true
    })
    await codexSettings.set({ ...(await codexSettings.get()), enabled: true })
    await createConnection(
      connectionCreateInput.parse({
        name: 'openai',
        kind: 'key',
        env: 'OPENAI_API_KEY',
        hosts: ['api.openai.com'],
        header: { name: 'authorization', template: 'Bearer {{value}}' },
        values: { value: openaiKey },
        profile_ids: ['default'],
      }),
    )
    await loginRows.insert({
      id: 'home-login',
      name: 'home@example.com',
      identity: 'acct-home/',
      email: 'home@example.com',
      organization: null,
      plan: 'pro',
      created_at: started,
      updated_at: started,
    })
    await secrets.set('claude_oauth_token', claudeToken, 'settings')
    const base = { repo_id: null, cwd: scratch, worktree: false, pr_urls: [] }
    await tasks.insert({ ...base, id: sandboxed, title: 'Sandboxed Claude' })
    await tasks.insert({ ...base, id: unsandboxed, title: 'Host Claude', sandbox: false })
    await tasks.insert({ ...base, id: codexAgent, title: 'Codex agent', runtime: 'codex', requested_model: 'gpt-5.5' })
    const event = {
      type: 'rate_limit_event',
      rate_limit_info: {
        status: 'allowed',
        unifiedWindows: { five_hour: { utilization: 0.81, resetsAt: 1_800_000_000 } },
      },
    }
    await messages.insert(sandboxed, { kind: 'sdk', payload: event as unknown as SDKMessage }, [])

    fake.status = status({ usage: null, usage_note: `Plan usage is unavailable: bad token ${echoedToken}` })
    const failing = await accountLimits({ refresh: true })
    fake.status = status()
    fake.error = new Error(`probe died holding ${echoedToken}`)
    refreshAccountLimits()
    await vi.waitFor(() => {
      expect(writes.join('')).toContain('the scheduled read failed')
    })
    fake.error = null
    const limits = await accountLimits({ refresh: false })
    stderr.mockRestore()

    const work = claudeKey('acct-work/org-1')
    const byKey = new Map(limits.accounts.map((a) => [a.key, a]))
    expect(byKey.size).toBe(4)
    expect([...byKey.keys()]).toEqual(expect.arrayContaining([CLAUDE_TOKEN_ACCOUNT, work, claudeKey('acct-home/')]))
    expect(byKey.get(CLAUDE_TOKEN_ACCOUNT)).toMatchObject({ source: 'task_stream', agent_count: 1 })
    expect(byKey.get(CLAUDE_TOKEN_ACCOUNT)?.windows[0]?.utilization).toBe(81)
    expect(byKey.get(work)).toMatchObject({ label: 'ri...@work.example', in_use: true, source: 'usage_api' })
    expect(byKey.get(work)?.agents).toEqual([{ id: unsandboxed, title: 'Host Claude' }])
    expect(byKey.get(claudeKey('acct-home/'))).toMatchObject({ label: 'ho...@example.com', in_use: false })
    const codex = limits.accounts.find((a) => a.runtime === 'codex')
    expect(codex).toMatchObject({ label: 'openai', windows: [], agents: [{ id: codexAgent, title: 'Codex agent' }] })
    expect(limits.accounts[0]?.key).toBe(CLAUDE_TOKEN_ACCOUNT)
    expect(failing.retry_at).not.toBeNull()
    expect((await accountReadings.list()).map((r) => r.key)).toEqual(
      expect.arrayContaining([work, CLAUDE_TOKEN_ACCOUNT]),
    )

    const audit = JSON.stringify((await auditEvents.page({ limit: 200 })).events)
    const outputs = [JSON.stringify(failing), JSON.stringify(limits), writes.join(''), audit]
    for (const text of outputs) {
      for (const value of [claudeToken, openaiKey, echoedToken]) {
        expect(text).not.toContain(value)
      }
    }
    expect(credentialFindings(JSON.stringify([failing, limits, writes]))).toEqual([])
  })

  it('serves the limits to the user and the EA, and refreshes on a POST', async () => {
    const { send } = userApi(createApp())
    expect((await send('GET', '/account/limits')).status).toBe(200)
    expect((await send('GET', '/account/limits', undefined, EA_AUTH)).status).toBe(200)
    const refreshed = await send<{ accounts: unknown[] }>('POST', '/account/limits/refresh', {})
    expect(refreshed.status).toBe(200)
    expect(refreshed.data.accounts.length).toBeGreaterThan(0)
    expect((await send('POST', '/account/limits/refresh', { force: true })).status).toBe(400)
  })
})
