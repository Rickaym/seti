import type { ReachedCount } from '@seti/shared'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MAX_REACHED_KEYS, reachedCounter } from './egress-reached.js'

const DAY = '2026-12-12'

afterEach(() => {
  vi.useRealTimers()
})

function counted(flushMs = 60_000) {
  const reports: ReachedCount[][] = []
  const counter = reachedCounter(async (counts) => {
    reports.push(counts)
    return Promise.resolve()
  }, flushMs)
  return { reports, counter }
}

describe('the count of what a proxy let through', () => {
  it('reports nothing per request, then one batch per window with requests and writes apart', () => {
    vi.useFakeTimers({ now: new Date(`${DAY}T10:00:00Z`) })
    const { reports, counter } = counted()
    const api = { host: 'api.example.com', port: 443 }
    for (let i = 0; i < 5; i += 1) {
      counter.count(api, 'allowlist', i < 2)
    }
    counter.count({ host: 'api.github.com', port: 443 }, 'github', true)
    expect(reports).toEqual([])
    vi.advanceTimersByTime(60_000)
    expect(reports).toEqual([
      [
        { day: DAY, host: 'api.example.com', port: 443, via: 'allowlist', requests: 5, writes: 2 },
        { day: DAY, host: 'api.github.com', port: 443, via: 'github', requests: 1, writes: 1 },
      ],
    ])
    vi.advanceTimersByTime(120_000)
    expect(reports).toHaveLength(1)
  })

  it('keeps ports, routes and UTC days apart', () => {
    vi.useFakeTimers({ now: new Date(`${DAY}T23:59:59Z`) })
    const { reports, counter } = counted()
    counter.count({ host: 'db.example.com', port: 443 }, 'allowlist', false)
    counter.count({ host: 'db.example.com', port: 8443 }, 'allowlist', false)
    counter.count({ host: 'db.example.com', port: 443 }, 'connection:c1', false)
    vi.setSystemTime(new Date('2026-12-13T00:00:01Z'))
    counter.count({ host: 'db.example.com', port: 443 }, 'allowlist', false)
    vi.advanceTimersByTime(60_000)
    expect(reports.flat().map(({ day, port, via }) => `${day} ${String(port)} ${via}`)).toEqual([
      `${DAY} 443 allowlist`,
      `${DAY} 8443 allowlist`,
      `${DAY} 443 connection:c1`,
      '2026-12-13 443 allowlist',
    ])
  })

  it('folds hosts past its cap, and names too long, into other', async () => {
    vi.useFakeTimers({ now: new Date(`${DAY}T10:00:00Z`) })
    const { reports, counter } = counted()
    for (let i = 0; i < MAX_REACHED_KEYS + 3; i += 1) {
      counter.count({ host: `h${String(i)}.example.com`, port: 443 }, 'allowlist', false)
    }
    counter.count({ host: `${'a'.repeat(260)}.com`, port: 443 }, 'allowlist', false)
    counter.count({ host: 'h0.example.com', port: 443 }, 'allowlist', false)
    await counter.flush()
    const [report = []] = reports
    expect(report).toHaveLength(MAX_REACHED_KEYS + 1)
    expect(report.find((count) => count.host === 'other')?.requests).toBe(4)
    expect(report.find((count) => count.host === 'h0.example.com')?.requests).toBe(2)
  })

  it('reports at once on flush, as a clean stop does, and nothing when nothing was counted', async () => {
    const { reports, counter } = counted()
    await counter.flush()
    expect(reports).toEqual([])
    counter.count({ host: 'api.example.com', port: 443 }, 'model', false)
    await counter.flush()
    await counter.flush()
    expect(reports).toHaveLength(1)
  })
})
