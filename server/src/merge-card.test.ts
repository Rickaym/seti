import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { EgressWrite } from '@seti/shared'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { tasks } from './db.js'
import { decideEgressWrite } from './egress-write-check.js'
import { classifyGitHub, settleWithBody } from './egress-writes.js'
import type { LaunchPlan } from './launch-plan.js'
import { noteMergeHold } from './merge-hold.js'
import { answerPermission } from './permission-rules.js'
import { mergeSkipped } from './session-options.js'
import { permissionRequests } from './store/permissions.js'
import { sandboxPolicy } from './store/sandbox.js'

const HEAD = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678'

vi.mock('./github.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  viewerLogin: async () => Promise.resolve('me'),
  gh: async (args: string[]) => {
    const line = args.join(' ')
    if (line.includes('mergeStateStatus')) {
      return Promise.resolve('CLEAN\n')
    }
    return line.includes('user/orgs') ? Promise.resolve('my-org\n') : Promise.reject(new Error('HTTP 404: Not Found'))
  },
}))

vi.mock('./pr-details.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  prDetails: async (urls: readonly string[]) =>
    Promise.resolve({
      details: new Map(
        urls.map((url) => [
          url,
          { title: 'Ship the card', ci: 'pending', review_decision: null, draft: false, head_oid: HEAD },
        ]),
      ),
      pending: [],
    } as never),
}))

const cwd = mkdtempSync(path.join(tmpdir(), 'seti-merge-card-'))
await tasks.insert({
  id: 'merge-card',
  title: 'Card',
  repo_id: null,
  cwd,
  worktree: false,
  pr_urls: ['https://github.com/my-org/card/pull/7'],
})
const task = await tasks.get('merge-card')
if (task === undefined) {
  throw new Error('the task was not stored')
}

const pending = async () => permissionRequests.pending(task.id)
async function opened() {
  await vi.waitFor(async () => {
    expect(await pending()).toHaveLength(1)
  })
  const [request] = await pending()
  if (request === undefined) {
    throw new Error('no request')
  }
  return request
}

/** A REST merge of my-org/card#7 as the proxy reads it, with the body the agent sends. */
function merging(body: unknown): EgressWrite {
  const classified = classifyGitHub('api.github.com', 'PUT', '/repos/my-org/card/pulls/7/merge')
  const write = classified.read ? null : settleWithBody(classified.write, 'merge', Buffer.from(JSON.stringify(body)))
  if (write === null) {
    throw new Error('not a merge')
  }
  return write
}

afterEach(async () => {
  for (const request of await pending()) {
    await answerPermission(task, request.id, { decision: 'deny' })
  }
})

describe('the card of a merge the GitHub write hold asks about', () => {
  it(
    'shows the head commit and the commit words in full, and Allow holds the merge to that head',
    { timeout: 30_000 },
    async () => {
      const body = 'Read from a file\nline two'
      const answer = decideEgressWrite(
        task.id,
        merging({ merge_method: 'squash', commit_title: 'Ship the card', commit_message: body }),
      )
      const request = await opened()
      await vi.waitFor(
        async () => {
          const shown = await permissionRequests.get(request.id)
          expect(shown?.plain?.actions[0], 'once GitHub named the head').toMatchObject({
            detail: 'at a1b2c3d',
            hint: HEAD,
          })
        },
        { timeout: 20_000, interval: 200 },
      )
      expect(request.plain?.actions[0]?.text).toMatch(/^Merge my-org\/card#7/)
      expect(request.plain?.message).toBe(`Ship the card\n\n${body}`)
      await answerPermission(task, request.id, { decision: 'allow' })
      await expect(answer).resolves.toEqual({ allow: true, head: HEAD })
    },
  )

  it('cuts a body past its cap and says how much it left out', async () => {
    const answer = decideEgressWrite(task.id, merging({ commit_message: 'x'.repeat(8100) }))
    const request = await opened()
    expect(request.plain?.message).toMatch(/\[Seti cut 100 more characters\]$/)
    await answerPermission(task, request.id, { decision: 'deny' })
    await expect(answer).resolves.toMatchObject({ allow: false })
  })
})

describe('where the merge prompt is skipped', () => {
  it('skips it in a closed sandbox only, never on Host network, where a git hook reaches the host network', async () => {
    const before = await sandboxPolicy.get()
    await sandboxPolicy.save({ ...before, enabled: true })
    noteMergeHold(task.id, { sandbox: { github: true } } as Pick<LaunchPlan, 'sandbox'>)
    try {
      expect(await mergeSkipped({ ...task, sandbox: true, host_network: false })).toBe(true)
      expect(await mergeSkipped({ ...task, sandbox: true, host_network: true })).toBe(false)
      expect(await mergeSkipped({ ...task, sandbox: false, host_network: false })).toBe(false)
    } finally {
      await sandboxPolicy.save(before)
      noteMergeHold(task.id, { sandbox: null })
    }
  })
})
