import { NO_LOGINS, type AccountStatus, type McpSessionState, type UsageWindow } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { mcpFailureHint, rateLimitResetAt } from './failure'

const NOW = Date.parse('2026-10-02T15:00:00Z')

function window(key: string, utilization: number | null, resets: string | null): UsageWindow {
  return { key, label: key, utilization, resets_at: resets }
}

function account(windows: UsageWindow[], event: AccountStatus['rate_limit_event'] = null): AccountStatus {
  return {
    account: null,
    logins: NO_LOGINS,
    health: { state: 'ok', message: '' },
    usage: { source: 'usage_api', observed_at: '2026-10-02T14:59:00Z', windows },
    usage_note: null,
    rate_limit_event: event,
    task_error: null,
    fetched_at: '2026-10-02T14:59:00Z',
  }
}

describe('rateLimitResetAt', () => {
  it('takes the latest reset of the windows that are full', () => {
    const status = account([
      window('five_hour', 100, '2026-10-02T17:40:00Z'),
      window('seven_day', 100, '2026-10-05T09:00:00Z'),
      window('seven_day_opus', 40, '2026-10-03T09:00:00Z'),
    ])
    expect(rateLimitResetAt(status, NOW)).toBe('2026-10-05T09:00:00Z')
  })

  it('falls back to the soonest window of a rejected rate limit event', () => {
    const event = {
      task_id: 't',
      task_title: 'Agent',
      at: '2026-10-02T14:58:00Z',
      status: 'rejected',
      rate_limit_type: 'five_hour',
      windows: [window('five_hour', null, '2026-10-02T17:40:00Z'), window('seven_day', null, '2026-10-06T00:00:00Z')],
    }
    expect(rateLimitResetAt(account([window('five_hour', 60, '2026-10-02T17:40:00Z')], event), NOW)).toBe(
      '2026-10-02T17:40:00Z',
    )
  })

  it('knows nothing without usage, or when every reset has passed', () => {
    expect(rateLimitResetAt(undefined, NOW)).toBeNull()
    expect(rateLimitResetAt(account([window('five_hour', 100, '2026-10-02T14:00:00Z')]), NOW)).toBeNull()
    expect(rateLimitResetAt(account([window('five_hour', 50, '2026-10-02T17:40:00Z')]), NOW)).toBeNull()
  })
})

const state = (
  status: McpSessionState['status'],
  reason: string | null,
  signIn: McpSessionState['sign_in'] = 'none',
): McpSessionState => ({
  status,
  reason,
  sign_in: signIn,
  at: '2026-10-02T14:00:00Z',
})

describe('mcpFailureHint', () => {
  it('names each kind of failure in plain words', () => {
    expect(mcpFailureHint(state('failed', 'connect ECONNREFUSED 127.0.0.1:3000'))).toBe(
      'Server not reachable: check it is running.',
    )
    expect(mcpFailureHint(state('failed', 'HTTP 401 Unauthorized'))).toBe('Needs sign-in.')
    expect(mcpFailureHint(state('failed', 'spawn langfuse-mcp ENOENT'))).toBe(
      'Server command not found: check its command in Settings, MCP servers.',
    )
    expect(mcpFailureHint(state('failed', 'Connection timed out after 30000ms'))).toBe(
      'Server did not answer in time: check it is running.',
    )
    expect(mcpFailureHint(state('failed', null))).toBe('Server failed to start.')
    expect(mcpFailureHint(state('needs-auth', 'Not signed in.', 'required'))).toBe('Needs sign-in.')
    expect(mcpFailureHint(state('needs-auth', null))).toBe('Needs sign-in: run /mcp in claude on the host.')
  })

  it('leaves working and missing servers to their own reason', () => {
    expect(mcpFailureHint(state('connected', null))).toBeNull()
    expect(mcpFailureHint(state('not_loaded', 'Its plugin is not loaded for this agent.'))).toBeNull()
  })
})
