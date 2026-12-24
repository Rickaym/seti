import type { AnalyticsState, PermissionRequest, Question } from '@seti/shared'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { asMod } from '../access.js'
import { createApp } from '../app.js'
import { sql } from '../db.js'
import { auditEvents } from '../store/audit.js'
import { userApi } from '../test-api.js'
import { EA_AUTH, USER_AUTH } from '../test-auth.js'
import { KEEP_ROWS } from './keep.js'
import { trackPermissionSettled, trackQuestionsAsked } from './requests.js'
import { recordingOn } from './settings.js'
import { PER_ACTOR_MINUTE, track } from './track.js'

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

const question = (): Question => ({
  id: 'question-1',
  group_id: 'group-1',
  task_id: 'task-1',
  task_title: 'A private title',
  subagent_id: null,
  tool_use_id: 'call-1',
  position: 0,
  header: 'Deploy',
  prompt: 'Deploy to the private host?',
  kind: 'yes_no',
  multi: false,
  options: [],
  secret: null,
  server: null,
  status: 'open',
  answer: null,
  answered_by: null,
  created_at: '2026-12-17T10:00:00.000Z',
  settled_at: null,
})

afterEach(() => {
  vi.useRealTimers()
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
    track('request_asked', { kind: 'question_secret' }, { outside: 'agent' })
    const [record] = (await state()).recent
    expect(record).toMatchObject({
      event: 'request_asked',
      properties: { kind: 'question_secret', surface: 'none', actor: 'agent' },
    })
    expect(record?.distinct_id).toMatch(RANDOM_ID)
    expect(record?.properties.install).toMatch(RANDOM_ID)
    const keys = Object.keys(record?.properties ?? {}).sort((a, b) => a.localeCompare(b))
    expect(keys).toEqual(['actor', 'install', 'kind', 'repeat', 'surface'])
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
    const [write, record] = (await state()).recent
    expect(record).toMatchObject({
      event: 'ea_call_ended',
      properties: { ended: 'hang-up', auto: false, background: true, duration_s: 95, surface: 'phone', actor: 'user' },
    })
    expect(write).toMatchObject({ event: 'api_write', properties: { route: '/api/ea/call-end', surface: 'phone' } })
  })

  it('counts a decided permission request with how long it waited and none of its text', async () => {
    const before = (await state()).kept
    trackPermissionSettled(request('pending'))
    trackPermissionSettled(request('denied'))
    const after = await state()
    expect(after.kept).toBe(before + 1)
    expect(after.recent[0]).toMatchObject({
      event: 'request_settled',
      properties: { kind: 'permission_tool', outcome: 'denied', wait_ms: 42_000, actor: 'system' },
    })
    expect(JSON.stringify(after.recent)).not.toContain('private-branch')
  })

  it('names who asked a question: an agent outside a request, a mod inside its call', async () => {
    trackQuestionsAsked([question()])
    await asMod({ id: 'sample', grants: [] }, async () => {
      trackQuestionsAsked([question()])
      return Promise.resolve()
    })
    const [byMod, byAgent] = (await state()).recent
    expect(byAgent?.properties).toMatchObject({ kind: 'question_yes_no', actor: 'agent' })
    expect(byMod?.properties).toMatchObject({ kind: 'question_yes_no', actor: 'mod' })
    expect(JSON.stringify([byAgent, byMod])).not.toContain('private')
  })

  it('caps what one actor records a minute and counts the rest as dropped', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-17T12:00:10.000Z'))
    const before = await state()
    for (let i = 0; i < PER_ACTOR_MINUTE + 30; i += 1) {
      trackPermissionSettled(request('allowed'))
    }
    const after = await state()
    expect(after.kept).toBe(before.kept + PER_ACTOR_MINUTE)
    expect(after.dropped).toBe(before.dropped + 30)
    vi.setSystemTime(new Date('2026-12-17T12:01:10.000Z'))
    trackPermissionSettled(request('allowed'))
    expect((await state()).kept).toBe(after.kept + 1)
  })

  it('keeps no more than its row limit once a write passes it', async () => {
    await sql`INSERT INTO analytics_event (at, record)
      SELECT '2026-12-17T00:00:00.000Z', '{}'::jsonb FROM generate_series(1, ${KEEP_ROWS})`
    track('ea_message_typed', {})
    const after = await state()
    expect(after.kept).toBe(KEEP_ROWS)
    expect(after.recent[0]?.event).toBe('ea_message_typed')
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
