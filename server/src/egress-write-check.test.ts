import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { EgressWrite } from '@seti/shared'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { sql, tasks } from './db.js'
import { grantCall } from './egress-grants.js'
import { decideEgressWrite } from './egress-write-check.js'
import { answerPermission } from './permission-rules.js'
import { permissionRequests, permissionRules } from './store/permissions.js'

/** What the host's gh answers, by a piece of its arguments; anything else is not found. */
const ghAnswers = vi.hoisted((): [string, string][] => [
  ['user/orgs', 'my-org\n'],
  ['branches/feat%2Fmine', 'false\n'],
  ['branches/shared', 'false\n'],
  ['--head feat/mine', 'me\n'],
  ['--head shared', 'dana\n'],
  ['releases/tags/v1', '1\n'],
])

vi.mock('./github.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  viewerLogin: async () => Promise.resolve('me'),
  gh: async (args: string[]) => {
    const answer = ghAnswers.find(([match]) => args.join(' ').includes(match))?.[1]
    return answer === undefined ? Promise.reject(new Error('HTTP 404: Not Found')) : Promise.resolve(answer)
  },
}))

const ID = 'egress-check'
await tasks.insert({
  id: ID,
  title: 'Egress',
  repo_id: null,
  cwd: mkdtempSync(path.join(tmpdir(), 'seti-egress-')),
  worktree: false,
  pr_urls: [],
})
const task = await tasks.get(ID)
if (task === undefined) {
  throw new Error('the task was not stored')
}

const base = { refs: [], mutations: [], merge: null, danger: null }
const push = (repo: string, refs = ['feat/x']): EgressWrite => ({
  ...base,
  host: 'github.com',
  method: 'POST',
  path: `/${repo}.git/git-receive-pack`,
  kind: 'push',
  repo,
  refs,
})
const api = (method: string, apiPath: string, over: Partial<EgressWrite> = {}): EgressWrite => ({
  ...base,
  host: 'api.github.com',
  method,
  path: apiPath,
  kind: 'api',
  repo: /^\/repos\/([^/]+\/[^/]+)/.exec(apiPath)?.[1] ?? null,
  ...over,
})
const merge = (repo = 'my-org/app') =>
  api('PUT', `/repos/${repo}/pulls/12/merge`, { merge: { number: 12, node: null, method: 'squash', auto: false } })

const pending = async () => permissionRequests.pending(ID)
const opened = async () => {
  await vi.waitFor(async () => {
    expect(await pending()).toHaveLength(1)
  })
  const [request] = await pending()
  if (request === undefined) {
    throw new Error('no request')
  }
  return request
}

afterEach(async () => {
  for (const request of await pending()) {
    await answerPermission(task, request.id, { decision: 'deny' })
  }
  for (const rule of await permissionRules.list(ID)) {
    await permissionRules.remove(ID, rule.id)
  }
  await sql`UPDATE task SET bypass_until = NULL WHERE id = ${ID}`
})

describe('a GitHub write the proxy reads, whichever process sent it', () => {
  it("lets ordinary writes inside the user's organisations through unasked", async () => {
    const graphql = api('POST', '/graphql', { mutations: ['addComment'] })
    for (const write of [
      push('my-org/app'),
      api('POST', '/repos/my-org/app/issues/1/comments'),
      api('POST', '/repos/my-org/app/pulls/1/comments/2/replies'),
      api('POST', '/repos/my-org/app/actions/workflows/3/dispatches'),
      graphql,
      api('DELETE', '/user/keys/1'),
    ]) {
      expect(await decideEgressWrite(ID, write)).toEqual({ allow: true })
    }
    expect(await pending()).toEqual([])
  })

  it('holds a merge open while the user decides, worded as a merge, and lets it on after Allow', async () => {
    const answer = decideEgressWrite(ID, merge())
    const request = await opened()
    expect(request).toMatchObject({ kind: 'egress', tool_name: 'GitHub', suggestions: [], editable: false })
    expect(request.plain?.actions[0]?.text).toMatch(/^Merge my-org\/app#12 by squash/)
    expect(request.reason).toBe('Merges ask. From a process Egress started')
    const retry = decideEgressWrite(ID, merge())
    expect(await pending(), 'a retry waits on the same request').toHaveLength(1)
    await answerPermission(task, request.id, { decision: 'allow' })
    await expect(answer).resolves.toEqual({ allow: true })
    await expect(retry).resolves.toEqual({ allow: true })
  })

  it("answers the user's Deny with their words, and holds a push to the default branch", async () => {
    const answer = decideEgressWrite(ID, push('my-org/app', ['main']))
    const request = await opened()
    expect(request.plain?.actions[0]?.text).toBe('Push main to my-org/app')
    await answerPermission(task, request.id, { decision: 'deny', message: 'not on main' })
    await expect(answer).resolves.toMatchObject({ allow: false, status: 403, reason: 'The user denied this write' })
  })

  it("asks outside the user's organisations unless a PushTo rule names the owner", async () => {
    const answer = decideEgressWrite(ID, api('POST', '/repos/other/tool/issues/1/comments'))
    const request = await opened()
    expect(request).toMatchObject({ caution: 'outward' })
    expect(request.reason).toMatch(/^Writes outside your organisations ask/)
    await answerPermission(task, request.id, { decision: 'deny' })
    await answer
    await permissionRules.add(ID, 'allow', 'PushTo(other)')
    expect(await decideEgressWrite(ID, api('POST', '/repos/other/tool/issues/1/comments'))).toEqual({ allow: true })
  })

  it("lets a merge through on the user's rule or answer for the agent's own command, and in Bypass", async () => {
    grantCall(ID, 'own-merge', { writes: [{ kind: 'merge', repo: 'my-org/app' }], ruled: true })
    expect(await decideEgressWrite(ID, merge())).toEqual({ allow: true })
    grantCall(ID, 'classified', { writes: [{ kind: 'merge', repo: 'my-org/other' }], ruled: false })
    const asked = decideEgressWrite(ID, merge('my-org/other'))
    await answerPermission(task, (await opened()).id, { decision: 'allow' })
    await expect(asked).resolves.toEqual({ allow: true })
    const until = new Date(Date.now() + 60 * 60 * 1000).toISOString()
    await sql`UPDATE task SET bypass_until = ${until} WHERE id = ${ID}`
    expect(await decideEgressWrite(ID, merge('my-org/third'))).toEqual({ allow: true })
  })

  it('asks before a destructive change inside the organisations, in Bypass too, worded with what it changes', async () => {
    const until = new Date(Date.now() + 60 * 60 * 1000).toISOString()
    await sql`UPDATE task SET bypass_until = ${until} WHERE id = ${ID}`
    const danger = { kind: 'repo_delete' as const, target: null, detail: null }
    const answer = decideEgressWrite(ID, api('DELETE', '/repos/my-org/app', { danger }))
    const request = await opened()
    expect(request.plain?.actions[0]?.text).toBe('Delete the repository my-org/app')
    expect(request.reason).toMatch(/^Destructive changes ask, in Bypass too/)
    await answerPermission(task, request.id, { decision: 'deny' })
    await expect(answer).resolves.toMatchObject({ allow: false, status: 403 })
  })

  it("asks before deleting a branch someone else's PR uses or a tag a release uses, not a plain branch of one's own", async () => {
    expect(await decideEgressWrite(ID, push('my-org/app', ['delete feat/mine']))).toEqual({ allow: true })
    expect(await decideEgressWrite(ID, push('my-org/app', ['delete tag v2']))).toEqual({ allow: true })
    const shared = decideEgressWrite(ID, push('my-org/app', ['delete shared']))
    expect((await opened()).plain?.actions[0]?.text).toBe('Delete branch shared on my-org/app, with an open PR by dana')
    await answerPermission(task, (await opened()).id, { decision: 'deny' })
    await shared
    const tag = { kind: 'tag_delete' as const, target: 'v1', detail: null }
    const released = decideEgressWrite(ID, api('DELETE', '/repos/my-org/app/git/refs/tags/v1', { danger: tag }))
    expect((await opened()).plain?.actions[0]?.text).toBe('Delete tag v1 on my-org/app, which a release uses')
    await answerPermission(task, (await opened()).id, { decision: 'deny' })
    await released
  })
})
