import type { ReachedCount } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { sql } from '../db.js'
import { EGRESS_KEEP_DAYS, egressDays, MAX_DAY_HOSTS } from './egress-days.js'

const DAY = '2026-12-12'

const count = (fields: Partial<ReachedCount>): ReachedCount => ({
  day: DAY,
  host: 'api.example.com',
  port: 443,
  via: 'allowlist',
  requests: 1,
  writes: 0,
  ...fields,
})

const rowsOf = async (taskId: string) =>
  sql<Record<string, unknown>[]>`SELECT * FROM egress_day WHERE task_id = ${taskId} ORDER BY day, host, port, via`

describe('egress day rows', () => {
  it('adds each report to one row per day, host, port and route, and stores nothing else', async () => {
    const task = 'egress-days-add'
    await egressDays.add(task, [count({ requests: 3, writes: 1 }), count({ via: 'github', host: 'api.github.com' })])
    await egressDays.add(task, [count({ requests: 2, writes: 2 })])
    const rows = await rowsOf(task)
    expect(rows.map((row) => Object.keys(row).sort((a, b) => a.localeCompare(b)))).toEqual(
      Array(2).fill(['day', 'host', 'port', 'requests', 'task_id', 'via', 'writes']),
    )
    expect(rows.map(({ host, via, requests, writes }) => [host, via, requests, writes])).toEqual([
      ['api.example.com', 'allowlist', 5, 3],
      ['api.github.com', 'github', 1, 0],
    ])
  })

  it('counts a host past the day cap, or one that is not a plain name, as other', async () => {
    const task = 'egress-days-cap'
    const many = Array.from({ length: MAX_DAY_HOSTS }, (_, i) => count({ host: `h${String(i)}.example.com` }))
    await egressDays.add(task, many)
    await egressDays.add(task, [
      count({ host: 'late.example.com' }),
      count({ host: 'h1.example.com' }),
      count({ host: 'late.example.com', day: '2026-12-13' }),
    ])
    await egressDays.add('egress-days-text', [count({ host: 'evil.test/?token=abc' }), count({ host: 'Upper.test' })])
    const rows = await rowsOf(task)
    expect(rows).toHaveLength(MAX_DAY_HOSTS + 2)
    expect(rows.find((row) => row.host === 'other' && row.day === DAY)).toMatchObject({ requests: 1 })
    expect(rows.find((row) => row.host === 'h1.example.com')).toMatchObject({ requests: 2 })
    expect(rows.find((row) => row.host === 'late.example.com')).toMatchObject({ day: '2026-12-13' })
    expect((await rowsOf('egress-days-text')).map((row) => [row.host, row.requests])).toEqual([['other', 2]])
  })

  it('lists the window by requests, totals each route, and prunes days past the keep', async () => {
    const task = 'egress-days-read'
    await egressDays.add(task, [
      count({ day: '2026-12-01', host: 'old.example.com', requests: 50 }),
      count({ day: '2026-12-10', host: 'busy.example.com', requests: 9, writes: 4 }),
      count({ day: '2026-12-11', host: 'busy.example.com', requests: 1 }),
      count({ day: '2026-12-11', host: 'api.github.com', via: 'github', requests: 3, writes: 1 }),
    ])
    expect(await egressDays.forTask(task, '2026-12-06')).toEqual([
      { host: 'busy.example.com', port: 443, via: 'allowlist', requests: 10, writes: 4, last_day: '2026-12-11' },
      { host: 'api.github.com', port: 443, via: 'github', requests: 3, writes: 1, last_day: '2026-12-11' },
    ])
    const routes = await egressDays.byRoute(task, '2026-12-06')
    expect(routes.get('github')).toEqual({ requests: 3, writes: 1, last_day: '2026-12-11' })
    const at = new Date(Date.parse('2026-12-01T12:00:00Z') + (EGRESS_KEEP_DAYS + 1) * 24 * 60 * 60 * 1000)
    await egressDays.prune(at)
    expect((await rowsOf(task)).map((row) => row.day)).toEqual(['2026-12-10', '2026-12-11', '2026-12-11'])
  })

  it('says when counting began', async () => {
    expect(await egressDays.since()).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  })
})
