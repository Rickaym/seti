import type { RequestPlain } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { watchPlain, type Worded } from './request-plain.js'

const words = (note: string, quick: boolean): RequestPlain => ({
  actions: [{ text: 'Merge acme/web#5 by squash', title: 'Fix it', quoted: false }],
  note,
  warn: false,
  quick,
  message: null,
  sends: false,
  edit: null,
  email: null,
  others: 0,
  steps: null,
  accounted: true,
})

/** Reads the given words in turn, the last one again once they run out. */
function reader(...all: (Worded | null)[]) {
  let at = 0
  return async () => Promise.resolve(all[Math.min(at++, all.length - 1)] ?? null)
}

describe('re-reading a waiting request', () => {
  it('turns a merge whose checks ran into one with Yes, saving only the words that changed', async () => {
    const running = words('CI running', false)
    const passing = words('CI passing', true)
    const kept: (RequestPlain | null)[] = []
    let waits = 4
    const read = reader({ plain: running, prs: true }, { plain: running, prs: true }, { plain: passing, prs: true })
    await watchPlain(
      running,
      read,
      async (plain) => {
        kept.push(plain)
        waits -= 1
        return Promise.resolve(waits > 0)
      },
      1,
    )
    expect(kept).toEqual([null, null, passing, null])
  })

  it('stops once the request was answered, and reads once for words without PR facts', async () => {
    const pushed = { ...words('', true), note: null }
    let reads = 0
    const counted = async () => {
      reads += 1
      return Promise.resolve({ plain: pushed, prs: false })
    }
    await watchPlain(null, counted, async () => Promise.resolve(true), 1)
    expect(reads).toBe(1)

    let answered = 0
    await watchPlain(
      null,
      reader({ plain: words('CI running', false), prs: true }),
      async () => {
        answered += 1
        return Promise.resolve(false)
      },
      1,
    )
    expect(answered).toBe(1)
  })

  it('gives up when the words cannot be read', async () => {
    let kept = 0
    await watchPlain(null, reader(null), async () => {
      kept += 1
      return Promise.resolve(true)
    })
    expect(kept).toBe(0)
  })
})
