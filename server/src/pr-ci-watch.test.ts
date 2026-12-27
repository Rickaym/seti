import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import { projectClaude } from '@seti/shared'
import { describe, expect, it, vi } from 'vitest'
import type { WatchedPr } from './github.js'
import { createCiWatch, notePushes } from './pr-ci-watch.js'
import type { PrSnapshot } from './pr-events.js'
import { createPrInputPoller } from './pr-inputs.js'

await vi.hoisted(async () => {
  const { mkdtempSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const nodePath = await import('node:path')
  const root = mkdtempSync(nodePath.join(tmpdir(), 'seti-pr-ci-watch-test-'))
  process.env.SETI_HOME = nodePath.join(root, 'seti')
  process.env.SETI_CLAUDE_HOME = nodePath.join(root, 'claude')
})

const WEB = 'https://github.com/acme/web/pull/1'
const API = 'https://github.com/acme/api/pull/2'
const SECOND = 1000
const MINUTE = 60 * SECOND

const pull = (url: string, overrides: Partial<WatchedPr> = {}): WatchedPr => ({
  url,
  subject: url.replace('https://github.com/', '').replace('/pull/', '#'),
  state: 'open',
  closed_at: null,
  conflicting: false,
  head_oid: 'abc1234',
  clean: true,
  base_ref: 'main',
  ci: null,
  checks: [],
  reviews: [],
  comments: [],
  ...overrides,
})

/** A poller over WEB, linked to t1, and API, linked to t2, with a clock the test moves. */
function harness() {
  const prs = new Map([
    [WEB, pull(WEB)],
    [API, pull(API)],
  ])
  const links: Record<string, string> = { [WEB]: 't1', [API]: 't2' }
  const snapshots = new Map<string, PrSnapshot>()
  const asked: string[][] = []
  const delivered: string[] = []
  const ci = createCiWatch()
  const clock = { now: Date.parse('2026-01-05T10:00:00Z') }
  const poller = createPrInputPoller({
    watched: async () => Promise.resolve([WEB, API]),
    listeners: async (url) => Promise.resolve([{ task_id: links[url] ?? '', tool_use_id: null }]),
    subtask: async () => Promise.resolve(null),
    snapshot: async (url) => Promise.resolve(snapshots.get(url)),
    save: async (url, snapshot) => {
      snapshots.set(url, snapshot)
      return Promise.resolve()
    },
    fetch: async (urls) => {
      asked.push([...urls])
      return Promise.resolve(new Map(urls.map((url) => [url, prs.get(url) ?? null])))
    },
    viewer: async () => Promise.resolve('octocat'),
    deliver: async (taskId, inputs) => {
      delivered.push(...inputs.map((input) => `${taskId} ${input.kind}`))
      return Promise.resolve()
    },
    linkedTo: async (taskIds) => Promise.resolve([WEB, API].filter((url) => taskIds.includes(links[url] ?? ''))),
    ci,
    now: () => clock.now,
    onError: (error) => {
      throw error
    },
  })
  const pass = (ms: number) => {
    clock.now += ms
  }
  return { prs, asked, delivered, ci, clock, pass, poller }
}

describe('CI results on their way', () => {
  it('asks GitHub nothing between full polls while no result is on its way', async () => {
    const { poller, asked } = harness()
    await poller.poll()
    await poller.pollCi()
    expect(asked).toEqual([[WEB, API]])
  })

  it('asks about the PRs of an agent that just pushed, for three minutes', async () => {
    const { poller, asked, ci, clock, pass } = harness()
    ci.pushed('t1', clock.now)
    await poller.pollCi()
    pass(3 * MINUTE + 1)
    await poller.pollCi()
    expect(asked).toEqual([[WEB]])
  })

  it.each([
    ['git push -u origin feat/x', null, ['t1']],
    ['gh pr create --fill', null, ['t1']],
    ['git push -u origin feat/x', 'agent_call', []],
    ['git status', null, []],
  ])('counts %s run under %s as a push by %j', (command, parent, pushers) => {
    const { ci } = harness()
    const message = {
      type: 'assistant',
      parent_tool_use_id: parent,
      message: { content: [{ type: 'tool_use', id: 'call', name: 'Bash', input: { command } }] },
    } as unknown as SDKMessage
    notePushes('t1', projectClaude(message), ci)
    expect(ci.pushers(Date.now())).toEqual(pushers)
  })

  it('reports a failure at the next look and a pass once it has held', async () => {
    const { poller, prs, delivered, asked, pass } = harness()
    prs.set(WEB, pull(WEB, { ci: 'pending' }))
    prs.set(API, pull(API, { ci: 'pending' }))
    await poller.poll()
    prs.set(WEB, pull(WEB, { ci: 'failure' }))
    prs.set(API, pull(API, { ci: 'success' }))
    pass(5 * SECOND)
    await poller.pollCi()
    expect(delivered).toEqual(['t1 ci_failed'])
    pass(5 * SECOND)
    await poller.pollCi()
    expect(delivered).toEqual(['t1 ci_failed'])
    pass(5 * SECOND)
    await poller.pollCi()
    expect(delivered).toEqual(['t1 ci_failed', 't2 ci_passed'])
    await poller.pollCi()
    expect(asked).toHaveLength(4)
  })

  it('takes back a pass when slower checks start before it has held', async () => {
    const { poller, prs, delivered, pass } = harness()
    prs.set(WEB, pull(WEB, { ci: 'pending' }))
    await poller.poll()
    for (const state of ['success', 'pending', 'success'] as const) {
      prs.set(WEB, pull(WEB, { ci: state }))
      pass(6 * SECOND)
      await poller.pollCi()
    }
    expect(delivered).toEqual([])
  })

  it('stops asking often about checks that run for over an hour, and about PRs no longer watched', () => {
    const { ci } = harness()
    const start = 0
    ci.settled(pull(WEB, { ci: 'pending' }), null, start)
    ci.settled(pull(WEB, { ci: 'pending' }), null, 60 * MINUTE)
    expect(ci.unfinished(60 * MINUTE)).toEqual([WEB])
    expect(ci.unfinished(61 * MINUTE)).toEqual([])
    ci.settled(pull(API, { ci: 'pending' }), null, start)
    ci.keep([WEB])
    expect(ci.unfinished(MINUTE)).toEqual([WEB])
  })

  it('polls every PR on the interval and those with CI on its way between', async () => {
    vi.useFakeTimers()
    try {
      const { poller, prs, asked, clock } = harness()
      prs.set(WEB, pull(WEB, { ci: 'pending' }))
      poller.start(MINUTE)
      for (let tick = 0; tick < 14; tick += 1) {
        clock.now += 5 * SECOND
        await vi.advanceTimersByTimeAsync(5 * SECOND)
      }
      poller.stop()
      expect(asked).toEqual([[WEB, API], [WEB], [WEB]])
    } finally {
      vi.useRealTimers()
    }
  })
})
