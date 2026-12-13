import { describe, expect, it } from 'vitest'
import { sql } from '../db.js'
import { MAX_DAY_SOCKETS, SOCKET_KEEP_DAYS, socketDays } from './socket-days.js'

const DAY = '2026-12-12'

const rowsOf = async (taskId: string) =>
  sql<Record<string, unknown>[]>`SELECT * FROM socket_day WHERE task_id = ${taskId} ORDER BY day, proto, class, port`

describe('socket day rows', () => {
  it('adds one sample per key and keeps only protocol, class and port', async () => {
    const task = 'socket-days-add'
    await socketDays.add(task, DAY, [
      { proto: 'udp', class: 'private', port: 5060 },
      { proto: 'tcp', class: 'loopback', port: 5432 },
    ])
    await socketDays.add(task, DAY, [{ proto: 'udp', class: 'private', port: 5060 }])
    const rows = await rowsOf(task)
    expect(rows.map((row) => Object.keys(row).sort((a, b) => a.localeCompare(b)))).toEqual(
      Array(2).fill(['class', 'day', 'port', 'proto', 'samples', 'task_id']),
    )
    expect(rows.map(({ proto, class: kind, port, samples }) => [proto, kind, port, samples])).toEqual([
      ['tcp', 'loopback', 5432, 1],
      ['udp', 'private', 5060, 2],
    ])
    expect(await socketDays.forTask(task, DAY)).toEqual([
      { proto: 'udp', class: 'private', port: 5060, samples: 2, last_day: DAY },
      { proto: 'tcp', class: 'loopback', port: 5432, samples: 1, last_day: DAY },
    ])
  })

  it('counts ports past the day cap as port 0', async () => {
    const task = 'socket-days-cap'
    const many = Array.from({ length: MAX_DAY_SOCKETS }, (_, i) => ({
      proto: 'udp' as const,
      class: 'public' as const,
      port: 10_000 + i,
    }))
    await socketDays.add(task, DAY, many)
    await socketDays.add(task, DAY, [
      { proto: 'udp', class: 'public', port: 30_000 },
      { proto: 'udp', class: 'public', port: 10_001 },
    ])
    const rows = await rowsOf(task)
    expect(rows).toHaveLength(MAX_DAY_SOCKETS + 1)
    expect(rows.find((row) => row.port === 0)).toMatchObject({ samples: 1 })
    expect(rows.find((row) => row.port === 10_001)).toMatchObject({ samples: 2 })
  })

  it('drops days past the keep window', async () => {
    const task = 'socket-days-prune'
    const at = new Date('2026-12-12T12:00:00Z')
    const old = new Date(at.getTime() - (SOCKET_KEEP_DAYS + 1) * 86_400_000).toISOString().slice(0, 10)
    await socketDays.add(task, old, [{ proto: 'tcp', class: 'public', port: 443 }])
    await socketDays.add(task, DAY, [{ proto: 'tcp', class: 'public', port: 443 }])
    await socketDays.prune(at)
    expect((await rowsOf(task)).map((row) => row.day)).toEqual([DAY])
  })
})
