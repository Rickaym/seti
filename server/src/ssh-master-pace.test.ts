import { describe, expect, it } from 'vitest'
import { afterLogin, noBackoff, noReservations, pace, waiting } from './ssh-master-pace.js'

describe('the pace of masters', () => {
  it('holds a place for each use told ready until its session shows or the hold lapses', () => {
    const held = { ...noReservations(), times: [1000, 1500, 2000], seen: 4 }
    expect(waiting(held, 4, 2500).times).toEqual([1000, 1500, 2000])
    expect(waiting(held, 6, 2500)).toEqual({ times: [2000], seen: 6 })
    expect(waiting(held, 4, 1000 + pace.reservationMs + 600).times).toEqual([2000])
  })

  it('backs off after three logins in a row that end at once, doubling, and a session resets it', () => {
    let backoff = noBackoff()
    for (let at = 0; at < 2; at++) {
      backoff = afterLogin(backoff, false, 500, 10_000)
    }
    expect(backoff).toEqual({ empty: 2, until: 0 })
    backoff = afterLogin(backoff, false, 500, 10_000)
    expect(backoff.until).toBe(10_000 + pace.backoffMs)
    backoff = afterLogin(backoff, false, 500, 20_000)
    expect(backoff.until).toBe(20_000 + 2 * pace.backoffMs)
    expect(afterLogin(backoff, false, pace.emptyLoginMs + 1, 30_000)).toEqual(backoff)
    expect(afterLogin(backoff, true, 500, 30_000)).toEqual(noBackoff())
    const long = Array.from({ length: 20 }).reduce<typeof backoff>((last) => afterLogin(last, false, 1, 0), noBackoff())
    expect(long.until).toBe(pace.maxBackoffMs)
  })
})
