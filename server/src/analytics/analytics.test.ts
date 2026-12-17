import type { AnalyticsState, PermissionRequest } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { createApp } from '../app.js'
import { auditEvents } from '../store/audit.js'
import { userApi } from '../test-api.js'
import { EA_AUTH, USER_AUTH } from '../test-auth.js'
import { trackPermissionEvent } from './requests.js'
import { recordingOn } from './settings.js'
import { track } from './track.js'

const api = userApi(createApp())

const RANDOM_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

const state = async () => api.sendOk<AnalyticsState>('GET', '/analytics')

const request = (settled: PermissionRequest['state']): PermissionRequest => ({
  id: 'request-1',
  task_id: 'task-1',
  tool_name: 'Bash',
  call_id: null,
  kind: 'tool',
  summary: 'git push origin private-branch',
  description: null,
  input: '{"command":"git push origin private-branch"}',
  reason: null,
  caution: null,
  suggestions: [],
  narrow: null,
  editable: false,
  prs: [],
  plain: null,
  state: settled,
  message: null,
  edited: [],
  created_at: '2026-12-17T10:00:00.000Z',
  decided_at: settled === 'pending' ? null : '2026-12-17T10:00:42.000Z',
  timeout_at: null,
  timed_out: false,
})

describe('usage analytics', () => {
  it('starts off and records nothing until the user turns it on', async () => {
    expect(await state()).toMatchObject({ recording: false, forbidden: false, kept: 0, recent: [] })
    track('ea_message_typed', {})
    expect((await state()).kept).toBe(0)
  })

  it('refuses the EA reading or changing it', async () => {
    expect((await api.send('GET', '/analytics', undefined, EA_AUTH)).status).toBe(403)
    expect((await api.send('PUT', '/analytics', { recording: true }, EA_AUTH)).status).toBe(403)
    expect((await state()).recording).toBe(false)
  })

  it('records catalogue events with random ids, and audits the switch', async () => {
    expect((await api.sendOk<AnalyticsState>('PUT', '/analytics', { recording: true })).recording).toBe(true)
    expect(await auditEvents.latest('system.analytics_changed')).toMatchObject({ detail: { recording: true } })
    track('request_asked', { kind: 'question_secret' }, { actor: 'agent' })
    const [record] = (await state()).recent
    expect(record).toMatchObject({
      event: 'request_asked',
      properties: { kind: 'question_secret', surface: 'none', actor: 'agent' },
    })
    expect(record?.distinct_id).toMatch(RANDOM_ID)
    expect(record?.properties.install).toMatch(RANDOM_ID)
    const keys = Object.keys(record?.properties ?? {}).sort((a, b) => a.localeCompare(b))
    expect(keys).toEqual(['actor', 'install', 'kind', 'surface'])
  })

  it('drops and counts an event whose properties do not fit the catalogue', async () => {
    const before = await state()
    track('request_asked', { kind: 'git push origin private-branch' } as never)
    const after = await state()
    expect(after.kept).toBe(before.kept)
    expect(after.dropped).toBe(before.dropped + 1)
  })

  it('carries the surface the client names on a write and the user as its actor', async () => {
    const end = { reason: 'hang-up', auto: false, hidden: true, duration_s: 95, hidden_s: 10 }
    await api.sendOk('PUT', '/ea/call-end', end, { ...USER_AUTH, 'x-seti-surface': 'phone' })
    const [record] = (await state()).recent
    expect(record).toMatchObject({
      event: 'ea_call_ended',
      properties: { ended: 'hang-up', auto: false, background: true, duration_s: 95, surface: 'phone', actor: 'user' },
    })
  })

  it('counts a settled permission request once, with how long it waited and none of its text', async () => {
    const before = (await state()).kept
    trackPermissionEvent('task-1', { type: 'permission', request: request('pending'), blocked: null })
    trackPermissionEvent('task-1', { type: 'permission', request: request('denied'), blocked: null })
    trackPermissionEvent('task-1', { type: 'permission', request: request('denied'), blocked: null })
    const after = await state()
    expect(after.kept).toBe(before + 1)
    expect(after.recent[0]).toMatchObject({
      event: 'request_settled',
      properties: { kind: 'permission_tool', outcome: 'denied', wait_ms: 42_000 },
    })
    expect(JSON.stringify(after.recent)).not.toContain('private-branch')
  })

  it('deletes the recorded events and audits how many went', async () => {
    const kept = (await state()).kept
    expect(kept).toBeGreaterThan(0)
    expect((await api.sendOk<AnalyticsState>('DELETE', '/analytics/events')).kept).toBe(0)
    expect(await auditEvents.latest('system.analytics_cleared')).toMatchObject({ detail: { events: kept } })
  })

  it('stays off while the operator forbids it, whatever the switch says', () => {
    expect(recordingOn(true, true)).toBe(false)
    expect(recordingOn(true, false)).toBe(true)
  })
})
