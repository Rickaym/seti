import { doctorReportSchema, type DoctorReport, type LaunchCanary, type SystemInfo } from '@seti/shared'
import { describe, expect, it, vi } from 'vitest'
import { createApp } from '../app.js'
import { userApi } from '../test-api.js'

const hostRuns = vi.hoisted(() => ({ count: 0 }))

vi.mock('../doctor-run.js', async (original) => ({
  ...(await original<object>()),
  hostChecks: async () => {
    hostRuns.count += 1
    return Promise.resolve([
      { section: 'Runtime', state: 'ok', label: 'node 24.1.0' },
      { section: 'Sandbox', state: 'fail', label: 'bwrap cannot create user namespaces', fix: 'sysctl' },
    ])
  },
}))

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

describe('the doctor route', () => {
  it('serves the setup and host checks with what is missing, and runs the host checks again on POST', async () => {
    const report = doctorReportSchema.parse(await sendOk<DoctorReport>('GET', '/system/doctor'))
    expect(report.checks.map((check) => check.section)).toEqual(
      expect.arrayContaining(['Sign-in', 'Notifications', 'Agents', 'Backups', 'Disk', 'Runtime', 'Sandbox']),
    )
    expect(report.checks.find((check) => check.id === 'sandbox-1')?.fix).toBe('sysctl')
    expect(report.missing.map((item) => item.id)).toEqual(['section-sandbox', 'push', 'first-agent'])
    const runs = hostRuns.count
    await sendOk<DoctorReport>('GET', '/system/doctor')
    expect(hostRuns.count).toBe(runs)
    await sendOk<DoctorReport>('POST', '/system/doctor')
    expect(hostRuns.count).toBe(runs + 1)
  })
})
