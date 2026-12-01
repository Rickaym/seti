import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import type { RefreshOutcome } from './share-follow.js'
import { ShareFollower, type Followed, type FollowTiming } from './share-follower.js'

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'share-follower-'))
const real = path.join(scratch, 'page.html')
fs.writeFileSync(real, 'one')

afterAll(() => {
  fs.rmSync(scratch, { recursive: true, force: true })
})

afterEach(() => {
  vi.useRealTimers()
})

const TIMING: FollowTiming = { debounceMs: 1_000, maxWaitMs: 5_000, sweepMs: 60_000, perHour: 2 }
const HOUR_MS = 3_600_000

function follower(outcome: RefreshOutcome = 'published', timing: FollowTiming = TIMING, files: Followed[] = []) {
  const refresh = vi.fn(async (_id: string) => Promise.resolve(outcome))
  const made = new ShareFollower(timing, { refresh, following: async () => Promise.resolve(files) }, () => Date.now())
  return { made, refresh }
}

describe('the share follower', () => {
  it('checks once after a burst of rapid edits goes quiet', async () => {
    vi.useFakeTimers()
    const { made, refresh } = follower()
    for (let i = 0; i < 5; i++) {
      made.schedule('a')
      await vi.advanceTimersByTimeAsync(300)
    }
    expect(refresh).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1_000)
    expect(refresh).toHaveBeenCalledTimes(1)
  })

  it('checks a file that never goes quiet by the longest wait', async () => {
    vi.useFakeTimers()
    const { made, refresh } = follower()
    for (let i = 0; i < 12; i++) {
      made.schedule('a')
      await vi.advanceTimersByTimeAsync(500)
    }
    expect(refresh).toHaveBeenCalledTimes(1)
  })

  it('makes a link that publishes or holds too often wait for its hourly window', async () => {
    vi.useFakeTimers()
    const { made, refresh } = follower('held')
    for (let i = 0; i < 3; i++) {
      made.schedule('a')
      await vi.advanceTimersByTimeAsync(1_000)
    }
    expect(refresh).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(HOUR_MS - 3_000)
    expect(refresh).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(2_000)
    expect(refresh).toHaveBeenCalledTimes(3)
  })

  it('does not count checks that found nothing new against the budget', async () => {
    vi.useFakeTimers()
    const { made, refresh } = follower('unchanged')
    for (let i = 0; i < 4; i++) {
      made.schedule('a')
      await vi.advanceTimersByTimeAsync(1_000)
    }
    expect(refresh).toHaveBeenCalledTimes(4)
  })

  it('reads a file only when its stamp moved, on a sweep or a change', async () => {
    vi.useFakeTimers()
    const { made, refresh } = follower('unchanged', TIMING, [{ id: 'a', real }])
    await made.sweep()
    await vi.advanceTimersByTimeAsync(1_000)
    expect(refresh).toHaveBeenCalledTimes(1)
    await made.sweep()
    await vi.advanceTimersByTimeAsync(1_000)
    expect(refresh).toHaveBeenCalledTimes(1)
    fs.writeFileSync(real, 'two, longer')
    await made.sweep()
    await vi.advanceTimersByTimeAsync(TIMING.maxWaitMs)
    expect(refresh).toHaveBeenCalledTimes(2)
    made.schedule('a')
    await vi.advanceTimersByTimeAsync(TIMING.maxWaitMs)
    expect(refresh).toHaveBeenCalledTimes(2)
    made.stop()
  })

  it("hears a change in the file's folder and ignores its neighbours", async () => {
    const { made, refresh } = follower('published', { ...TIMING, debounceMs: 50 }, [{ id: 'a', real }])
    await made.sync()
    fs.writeFileSync(path.join(scratch, 'neighbour.txt'), 'x')
    await new Promise((resolve) => setTimeout(resolve, 300))
    expect(refresh).not.toHaveBeenCalled()
    fs.writeFileSync(real, 'three')
    await vi.waitFor(() => {
      expect(refresh).toHaveBeenCalledWith('a')
    })
    made.stop()
  })
})
