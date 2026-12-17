import type { AnalyticsState, MessageBody, RuntimeEvent } from '@seti/shared'
import { beforeAll, describe, expect, it } from 'vitest'
import { createApp } from '../app.js'
import { audit } from '../audit.js'
import { userApi } from '../test-api.js'
import { USER_AUTH } from '../test-auth.js'
import { track } from './track.js'
import { trackTurnEnds } from './work.js'

const api = userApi(createApp())

const state = async () => api.sendOk<AnalyticsState>('GET', '/analytics')

const newest = async () => (await state()).recent[0]

const SECRET = 'private-customer-name'

beforeAll(async () => {
  await api.sendOk('PUT', '/analytics', { recording: true })
})

describe('server usage events', () => {
  it('counts a write by its route template and surface, never its path or body', async () => {
    const end = { reason: 'hang-up', auto: false, hidden: false, duration_s: 5, hidden_s: null }
    await api.sendOk('PUT', '/ea/call-end', end, { ...USER_AUTH, 'x-seti-surface': 'desktop' })
    expect(await newest()).toMatchObject({
      event: 'api_write',
      properties: { route: '/api/ea/call-end', method: 'PUT', status: '2xx', surface: 'desktop', actor: 'user' },
    })
  })

  it('leaves out reads, background writes and catch-all routes', async () => {
    const before = (await state()).kept
    await api.send('PUT', '/notifications/focus', { focused: true, scope: null })
    await api.send('POST', `/no-such-route/${SECRET}`, {})
    expect((await state()).kept).toBe(before)
  })

  it('counts an audited change that is usage by its kind alone, and ignores the rest', async () => {
    const before = (await state()).kept
    await audit.record({
      actor: 'user',
      kind: 'task.renamed',
      subject_type: 'task',
      subject_id: 'task-1',
      summary: `Renamed task to ${SECRET}`,
      detail: { title: SECRET },
    })
    await audit.record({ actor: 'system', kind: 'system.channel_polled', subject_type: 'system', summary: SECRET })
    const after = await state()
    expect(after.kept).toBe(before + 1)
    expect(after.recent[0]).toMatchObject({ event: 'agent_action', properties: { action: 'rename', actor: 'user' } })
    expect(JSON.stringify(after.recent)).not.toContain(SECRET)
  })

  it('counts each turn a runtime ended with its runtime, steps, time and cost, and none of its text', async () => {
    const body = { kind: 'sdk', runtime: 'codex', payload: {} } as unknown as MessageBody
    const ended: RuntimeEvent = {
      v: 1,
      thread: 'thread-1',
      type: 'turn.ended',
      turnId: 'turn-1',
      status: 'ok',
      result: SECRET,
      cause: 'input',
      steps: 12,
      costUsd: 0.4321,
      durationMs: 65_000,
      answered: [],
    }
    trackTurnEnds(body, [ended])
    expect(await newest()).toMatchObject({
      event: 'turn_finished',
      properties: {
        runtime: 'codex',
        status: 'ok',
        cause: 'input',
        steps: 12,
        duration_ms: 65_000,
        cost_cents: 43,
        actor: 'agent',
      },
    })
    expect(JSON.stringify(await newest())).not.toContain(SECRET)
  })

  it('records nothing for an audited write that did not commit', async () => {
    const before = (await state()).kept
    const failing = { actor: 'user', kind: 'task.renamed', subject_type: 'task', summary: 'bad\u0000byte' } as const
    await audit.recordWith(
      async () => Promise.resolve(1),
      () => failing,
    )
    expect((await state()).kept).toBe(before)
  })

  it('counts writes in a lane of their own, so a full user minute never drops them', async () => {
    for (let i = 0; i < 130; i += 1) {
      track('message_sent', {}, { outside: 'user' })
    }
    const end = { reason: 'hang-up', auto: false, hidden: false, duration_s: 5, hidden_s: null }
    await api.sendOk('PUT', '/ea/call-end', end)
    expect(await newest()).toMatchObject({ event: 'api_write', properties: { route: '/api/ea/call-end' } })
  })
})
