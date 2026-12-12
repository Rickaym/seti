import type { LaunchCanary, SystemInfo } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { createApp } from '../app.js'
import { userApi } from '../test-api.js'

const { send, sendOk } = userApi(createApp())

describe('the launch canary route', () => {
  it('runs the canary with no agent to start, and the system read carries its line', async () => {
    const canary = await sendOk<LaunchCanary>('POST', '/system/canary', { trigger: 'doctor' })
    expect(['skipped', 'unavailable']).toContain(canary.state)
    expect(canary.trigger).toBe('doctor')
    expect(canary.line).toMatch(/^(Launch check skipped|Sandbox unavailable) for seti doctor: .+\.$/)
    expect((await sendOk<SystemInfo>('GET', '/system')).canary).toEqual(canary)
  })

  it('refuses an unknown trigger and a malformed agent id', async () => {
    expect((await send('POST', '/system/canary', { trigger: 'nightly' })).status).toBe(400)
    expect((await send('POST', '/system/canary', { trigger: 'move', task_ids: ['../x'] })).status).toBe(400)
  })
})
