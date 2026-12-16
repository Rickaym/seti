import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { egressWrite, type EgressWrite } from '@seti/shared'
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
const MOVED = 'b1b2c3d4e5f60718293a4b5c6d7e8f9012345678'

/** The head commit GitHub gives the pull request now, or none when Seti cannot read it. */
const github = vi.hoisted(() => ({ head: 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678' }))

vi.mock('./github.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  viewerLogin: async () => Promise.resolve('me'),
  gh: async (args: string[]) => {
    const line = args.join(' ')
    if (line.includes('mergeStateStatus')) {
      return Promise.resolve('CLEAN\n')
    }
    if (line.includes('id=PR_card')) {
      return Promise.resolve('my-org/card 7')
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
          { title: 'Ship the card', ci: 'pending', review_decision: null, draft: false, head_oid: github.head },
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

/** Waits until the card's merge action reads as expected, once GitHub's facts arrived. */
async function shows(id: string, action: Record<string, unknown>) {
  await vi.waitFor(
    async () => {
      expect((await permissionRequests.get(id))?.plain?.actions[0]).toMatchObject(action)
    },
    { timeout: 20_000, interval: 200 },
  )
}

/** A merge of my-org/card#7 as the proxy reads it, with the body the agent sends. */
function merging(body: unknown, at = '/repos/my-org/card/pulls/7/merge'): EgressWrite {
  const classified = classifyGitHub('api.github.com', at.startsWith('/graphql') ? 'POST' : 'PUT', at)
  const need = at.startsWith('/graphql') ? 'graphql' : 'merge'
  const write = classified.read ? null : settleWithBody(classified.write, need, Buffer.from(JSON.stringify(body)))
  if (write === null) {
    throw new Error('not a merge')
  }
  return egressWrite.parse(write)
}

afterEach(async () => {
  github.head = HEAD
  for (const request of await pending()) {
    await answerPermission(task, request.id, { decision: 'deny' })
  }
})

describe('the card of a merge the GitHub write hold asks about', () => {
  it(
    'shows the head it pins and the commit words in full, and Allow pins the merge to it',
    { timeout: 30_000 },
    async () => {
      const body = 'Read from a file\nline two'
      const answer = decideEgressWrite(
        task.id,
        merging({ merge_method: 'squash', commit_title: 'Ship the card', commit_message: body }),
      )
      const request = await opened()
      await shows(request.id, { detail: 'pinned at a1b2c3d', hint: HEAD })
      expect((await permissionRequests.get(request.id))?.plain?.message).toBe(`Ship the card\n\n${body}`)
      await answerPermission(task, request.id, { decision: 'allow', head: HEAD })
      await expect(answer).resolves.toEqual({ allow: true, head: HEAD })
    },
  )

  it(
    'refuses an Allow for a head the card no longer shows, and the request waits on',
    { timeout: 30_000 },
    async () => {
      const answer = decideEgressWrite(task.id, merging({ merge_method: 'squash' }))
      const request = await opened()
      await shows(request.id, { hint: HEAD })
      await expect(answerPermission(task, request.id, { decision: 'allow', head: MOVED })).rejects.toMatchObject({
        status: 409,
      })
      expect(await pending()).toHaveLength(1)
      await answerPermission(task, request.id, { decision: 'deny' })
      await expect(answer).resolves.toMatchObject({ allow: false })
    },
  )

  it('says plainly when it cannot pin the merge, and lets it go unpinned', { timeout: 30_000 }, async () => {
    github.head = ''
    const answer = decideEgressWrite(task.id, merging({ merge_method: 'squash' }))
    const request = await opened()
    await shows(request.id, { detail: 'not pinned to a commit' })
    await answerPermission(task, request.id, { decision: 'allow' })
    await expect(answer).resolves.toEqual({ allow: true })
  })

  it('says an auto-merge is pinned only as it starts', { timeout: 30_000 }, async () => {
    const query =
      'mutation($input: EnablePullRequestAutoMergeInput!) { enablePullRequestAutoMerge(input: $input) { clientMutationId } }'
    const answer = decideEgressWrite(
      task.id,
      merging({ query, variables: { input: { pullRequestId: 'PR_card', mergeMethod: 'SQUASH' } } }, '/graphql'),
    )
    const request = await opened()
    await shows(request.id, { detail: 'pinned at a1b2c3d as auto-merge starts' })
    expect(request.plain?.actions[0]?.text).toMatch(/with any commits pushed to it until then/)
    await answerPermission(task, request.id, { decision: 'deny' })
    await expect(answer).resolves.toMatchObject({ allow: false })
  })

  it('cuts long words within their cap, saying how much, and shows hidden characters as marks', () => {
    const write = merging({
      commit_title: 's'.repeat(1100),
      commit_message: `fine\u202Eevil\u200B\u2028\u{E0041}${'x'.repeat(8100)}`,
    })
    expect(write.merge?.subject?.length).toBeLessThanOrEqual(1000)
    expect(write.merge?.subject).toMatch(/\[Seti cut \d+ more characters\]$/)
    expect(write.merge?.body?.length).toBeLessThanOrEqual(8000)
    expect(write.merge?.body).toMatch(/^fine<U\+202E>evil<U\+200B><U\+2028><U\+E0041>x/)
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
