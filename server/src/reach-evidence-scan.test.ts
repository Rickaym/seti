import { describe, expect, it } from 'vitest'
import type { PathPlaces } from './reach-evidence-paths.js'
import { agentEvidence, READ_SCAN_MS, type RowSource } from './reach-evidence-scan.js'
import type { ToolCallRow } from './store/tool-call-rows.js'

const PLACES: PathPlaces = { home: '/home/u', seti: [], hidden: [], own: ['/home/u/work'], readOnly: [] }

/** A long shell line full of addresses, paths and options, as a busy agent's history holds. */
const LINE = Array.from({ length: 120 }, (_, i) => `curl -o /srv/out${String(i)}/f.bin https://h${String(i)}.test/x`)
  .join(' && ')
  .slice(0, 15_000)

function rows(count: number): ToolCallRow[] {
  return Array.from({ length: count }, (_, i) => {
    const content = [{ type: 'tool_use', id: `t${String(i)}`, name: 'Bash', input: { command: LINE } }]
    const calls = JSON.stringify({ type: 'assistant', message: { role: 'assistant', content } })
    return { id: i + 1, created_at: '2026-12-10T10:00:00.000Z', calls }
  })
}

const sourceOf =
  (all: readonly ToolCallRow[]): RowSource =>
  async (_task, afterId, _since, limit) =>
    Promise.resolve(all.filter((row) => row.id > afterId).slice(0, limit))

/** The longest the event loop waited for a 5 ms timer while `work` ran. */
async function longestStall(work: Promise<unknown>): Promise<number> {
  let longest = 0
  let last = performance.now()
  const timer = setInterval(() => {
    const now = performance.now()
    longest = Math.max(longest, now - last)
    last = now
  }, 5)
  try {
    await work
  } finally {
    clearInterval(timer)
  }
  return longest
}

describe('the scan of a long history', () => {
  it('answers within its time, keeps the event loop moving, and reads the rest in the background', async () => {
    const source = sourceOf(rows(20_000))
    const started = performance.now()
    let first: Awaited<ReturnType<typeof agentEvidence>> | undefined
    const stall = await longestStall(
      agentEvidence('scan-long', PLACES, '2026-12-01', source).then((found) => {
        first = found
      }),
    )
    expect(performance.now() - started).toBeLessThan(READ_SCAN_MS + 1500)
    expect(stall).toBeLessThan(250)
    expect(first?.complete).toBe(false)
    expect(first?.tallies.length).toBeGreaterThan(0)
  }, 120_000)

  it('says the scan is complete once every row is read', async () => {
    const source = sourceOf(rows(50))
    const found = await agentEvidence('scan-short', PLACES, '2026-12-01', source)
    expect(found.complete).toBe(true)
    expect(found.tallies.find((tally) => tally.name === 'h0.test:443')?.count).toBe(50)
  })
})
