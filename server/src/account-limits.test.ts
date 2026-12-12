import { CLAUDE_TOKEN_ACCOUNT, tightestWindow, type UsageWindow } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import {
  buildAccountLimits,
  claudeKey,
  maskEmail,
  planLabel,
  type ClaudeAccount,
  type LimitInputs,
  type LimitReading,
} from './account-limits.js'

const window = (key: string, label: string, utilization: number | null): UsageWindow => ({
  key,
  label,
  utilization,
  resets_at: '2026-12-11T15:00:00.000Z',
})

const reading = (fiveHour: number, weekly = 10, source: LimitReading['source'] = 'usage_api'): LimitReading => ({
  windows: [window('five_hour', '5-hour', fiveHour), window('seven_day', 'Weekly', weekly)],
  source,
  read_at: '2026-12-11T12:00:00.000Z',
})

const WORK = claudeKey('acct-work/org-1')
const HOME = claudeKey('acct-home/')

const login = (key: string, over: Partial<ClaudeAccount> = {}): ClaudeAccount => ({
  key,
  login_id: null,
  name: null,
  email: null,
  plan: null,
  in_use: false,
  ...over,
})

const inputs = (over: Partial<LimitInputs> = {}): LimitInputs => ({
  logins: [],
  host: { reading: null, note: null },
  token: null,
  keyed: [],
  kept: new Map(),
  agents: [],
  ...over,
})

describe('account labels', () => {
  it('masks an email to its first two characters and its domain', () => {
    expect(maskEmail('ricky.sone@example.com')).toBe('ri...@example.com')
    expect(maskEmail('a@b.io')).toBe('a...@b.io')
    expect(maskEmail('not-an-email')).toBe('no...')
  })

  it('names a plan as Claude does', () => {
    expect(planLabel('claude_max')).toBe('Max')
    expect(planLabel('pro')).toBe('Pro')
    expect(planLabel(null)).toBeNull()
  })

  it('gives each Claude login an opaque key that does not show its ids', () => {
    expect(WORK).toMatch(/^claude:[0-9a-f]{16}$/)
    expect(WORK).not.toContain('acct-work')
    expect(claudeKey('acct-work/org-1')).toBe(WORK)
  })
})

describe('buildAccountLimits', () => {
  it('lists several Claude logins, the one in use read live and the others from their kept reading', () => {
    const accounts = buildAccountLimits(
      inputs({
        logins: [
          login(WORK, { login_id: 'l-work', name: 'Work', email: 'ricky@work.example', plan: 'max', in_use: true }),
          login(HOME, { login_id: 'l-home', name: 'home@example.com', email: 'home@example.com', plan: 'pro' }),
        ],
        host: { reading: reading(40), note: null },
        kept: new Map([[HOME, reading(92, 50)]]),
        agents: [
          { id: 'a1', title: 'Fix the build', account: WORK },
          { id: 'a2', title: 'Docs', account: WORK },
        ],
      }),
    )
    expect(accounts.map((a) => [a.label, a.detail, a.in_use, a.source, a.agent_count])).toEqual([
      ['ho...@example.com', 'Pro, ho...@example.com', false, 'kept', 0],
      ['Work', 'Max, ri...@work.example', true, 'usage_api', 2],
    ])
    expect(accounts.map((a) => a.login_id)).toEqual(['l-home', 'l-work'])
    expect(accounts[0]?.note).toMatch(/^Read while Claude Code used this login/)
    expect(accounts[1]?.agents).toEqual([
      { id: 'a1', title: 'Fix the build' },
      { id: 'a2', title: 'Docs' },
    ])
  })

  it('shows the same account seen twice, as a saved login and through many sandboxes, once', () => {
    const accounts = buildAccountLimits(
      inputs({
        logins: [
          login(WORK, { name: 'Work', in_use: true }),
          login(WORK, { email: 'ricky@work.example', in_use: true }),
        ],
        host: { reading: reading(20), note: null },
        agents: Array.from({ length: 30 }, (_, i) => ({
          id: `t${String(i)}`,
          title: `Agent ${String(i)}`,
          account: WORK,
        })),
      }),
    )
    expect(accounts).toHaveLength(1)
    expect(accounts[0]?.agent_count).toBe(30)
    expect(accounts[0]?.agents).toHaveLength(20)
  })

  it('says why a key reports nothing, in plain words and with no windows', () => {
    const accounts = buildAccountLimits(
      inputs({
        keyed: [
          { key: 'codex:c1', runtime: 'codex', label: 'openai', detail: 'OpenAI API key' },
          { key: 'gemini:g1', runtime: 'gemini', label: 'gemini', detail: 'Gemini API key' },
          { key: 'endpoint:lab', runtime: 'endpoint', label: 'lab', detail: 'Custom endpoint at llm.lab.example' },
        ],
        agents: [{ id: 'c', title: 'Codex agent', account: 'codex:c1' }],
      }),
    )
    expect(accounts.map((a) => [a.key, a.windows.length, a.read_at])).toEqual([
      ['gemini:g1', 0, null],
      ['endpoint:lab', 0, null],
      ['codex:c1', 0, null],
    ])
    expect(accounts.find((a) => a.key === 'codex:c1')?.note).toMatch(/no plan limits for an API key/)
    expect(accounts.find((a) => a.key === 'gemini:g1')?.note).toMatch(/only for a Google account sign-in/)
    expect(accounts.find((a) => a.key === 'codex:c1')?.agent_count).toBe(1)
  })

  it('keeps the last reading of the login in use when the provider fails, with the reason', () => {
    const [account] = buildAccountLimits(
      inputs({
        logins: [login(WORK, { name: 'Work', in_use: true })],
        host: { reading: null, note: 'Plan usage is unavailable: plan usage timed out' },
        kept: new Map([[WORK, reading(70)]]),
      }),
    )
    expect(account).toMatchObject({ source: 'kept', note: 'Plan usage is unavailable: plan usage timed out' })
    expect(account?.windows).toHaveLength(2)
  })

  it('says a login was never read rather than showing an empty reading', () => {
    const [account] = buildAccountLimits(inputs({ logins: [login(HOME, { name: 'Home' })] }))
    expect(account).toMatchObject({ windows: [], read_at: null, source: null })
    expect(account?.note).toMatch(/has not read this one yet/)
  })

  it('reads the stored token from agents turns, apart from the login', () => {
    const empty = buildAccountLimits(inputs({ token: { reading: null } }))
    expect(empty[0]).toMatchObject({ key: CLAUDE_TOKEN_ACCOUNT, label: 'Claude token', windows: [] })
    expect(empty[0]?.note).toMatch(/only in agents' turns/)
    const read = buildAccountLimits(
      inputs({
        logins: [login(WORK, { name: 'Work', in_use: true })],
        host: { reading: reading(10), note: null },
        token: { reading: reading(85, 30, 'task_stream') },
        agents: [{ id: 's', title: 'Sandboxed', account: CLAUDE_TOKEN_ACCOUNT }],
      }),
    )
    expect(read.map((a) => [a.key, a.source, a.agent_count])).toEqual([
      [CLAUDE_TOKEN_ACCOUNT, 'task_stream', 1],
      [WORK, 'usage_api', 0],
    ])
  })

  it('sorts the account nearest a limit first, by its fullest window', () => {
    const accounts = buildAccountLimits(
      inputs({
        logins: [login(WORK, { name: 'Work', in_use: true }), login(HOME, { name: 'Home' })],
        host: { reading: reading(30, 96), note: null },
        kept: new Map([[HOME, reading(90)]]),
        keyed: [{ key: 'codex:c1', runtime: 'codex', label: 'a-key', detail: 'OpenAI API key' }],
      }),
    )
    expect(accounts.map((a) => a.label)).toEqual(['Work', 'Home', 'a-key'])
    expect(tightestWindow(accounts[0]?.windows ?? [])?.key).toBe('seven_day')
  })
})
