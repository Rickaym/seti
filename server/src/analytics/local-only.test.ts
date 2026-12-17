import { ANALYTICS_EVENTS, isLocalOnly, type AnalyticsState } from '@seti/shared'
import { beforeAll, describe, expect, it } from 'vitest'
import { createApp } from '../app.js'
import { audit } from '../audit.js'
import { DEMO_ENV } from '../demo/env.js'
import { SECURITY_ROUTES } from '../seti-tools/route-coverage/security.js'
import { userApi } from '../test-api.js'
import { isSecurityRoute } from './local-only.js'
import { track } from './track.js'

const api = userApi(createApp())

const state = async () => api.sendOk<AnalyticsState>('GET', '/analytics')

const SECURITY_AREAS = [
  'sandbox',
  'access_default',
  'permission_rules',
  'permission_timeout',
  'connections',
  'secrets',
  'ssh',
  'network_hosts',
  'sharing',
  'sign_in',
  'analytics',
] as const

beforeAll(async () => {
  await api.sendOk('PUT', '/analytics', { recording: true })
})

describe('events that stay on this install', () => {
  it('marks every sign-in event and every security area as local-only, and nothing else', () => {
    for (const action of ANALYTICS_EVENTS.auth_event.shape.action.options) {
      expect(isLocalOnly('auth_event', { action }), action).toBe(true)
    }
    for (const area of ANALYTICS_EVENTS.setting_changed.shape.area.options) {
      expect(isLocalOnly('setting_changed', { area }), area).toBe((SECURITY_AREAS as readonly string[]).includes(area))
    }
    expect(isLocalOnly('message_sent', {})).toBe(false)
    expect(isLocalOnly('agent_action', { action: 'stop' })).toBe(false)
  })

  it('marks a write to every route of the security table as local-only, and a plain write not', () => {
    for (const key of Object.keys(SECURITY_ROUTES)) {
      const [method = '', route = ''] = key.split(' ')
      expect(isSecurityRoute(method, route), key).toBe(true)
    }
    expect(isSecurityRoute('PUT', '/api/ea/call-end')).toBe(false)
  })

  it('stores the mark with each event as it is kept', async () => {
    await audit.record({ actor: 'user', kind: 'system.signin', subject_type: 'system', summary: 'Signed in' })
    track('message_sent', {}, { outside: 'user' })
    const [message, signin] = (await state()).recent
    expect(signin).toMatchObject({ event: 'auth_event', local_only: true })
    expect(message).toMatchObject({ event: 'message_sent', local_only: false })
  })

  it('keeps the public demo recording nothing', () => {
    expect(DEMO_ENV.SETI_ANALYTICS).toBe('off')
  })
})
