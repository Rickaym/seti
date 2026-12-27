import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { EgressWrite } from '@seti/shared'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { sql, tasks } from './db.js'
import { grantCall } from './egress-grants.js'
import { decideEgressWrite } from './egress-write-check.js'
import { settleWithBody } from './egress-writes.js'
import { answerPermission } from './permission-rules.js'
import { permissionRequests, permissionRules } from './store/permissions.js'

/** What the host's gh answers, by a piece of its arguments; anything else is not found. */
const ghAnswers = vi.hoisted((): [string, string][] => [
  ['user/orgs', 'my-org\n'],
  ['branches/feat/mine', 'false\n'],
  ['branches/shared', 'false\n'],
  ['--head feat/mine', 'me\n'],
  ['--head shared', 'dana\n'],
  ['releases/tags/v1', '1\n'],
  ['repos/my-org/app --jq .default_branch', 'main\n'],
  ['repos/my-org/base --jq .default_branch', 'main\n'],
  ['branches/release', 'true\n'],
  ['repositories/123 --jq .full_name', 'my-org/app\n'],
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
  it('asks about an ordinary write by default, and Always adds the rule that lets the next one through', async () => {
    const comment = api('POST', '/repos/my-org/app/issues/1/comments')
    const answer = decideEgressWrite(ID, comment)
    const request = await opened()
    expect(request.plain?.actions[0]?.text).toBe('Comment on my-org/app#1')
    expect(request.reason).toBe('GitHub writes ask until a rule of yours allows them. From a process Egress started')
    expect(request.suggestions).toEqual(['GitHub(comment: my-org/app)'])
    await answerPermission(task, request.id, { decision: 'always', scope: 'agent' })
    await expect(answer).resolves.toEqual({ allow: true })
    expect((await permissionRules.list(ID)).map((rule) => `${rule.behavior} ${rule.rule}`)).toEqual([
      'allow GitHub(comment: my-org/app)',
    ])
    expect(await decideEgressWrite(ID, comment)).toEqual({ allow: true })
  })

  it("follows the user's GitHub rules for any process: GitHub(*) leaves merges out, Ask beats Allow, Deny refuses", async () => {
    await permissionRules.add(ID, 'allow', 'GitHub(*)')
    for (const write of [
      push('my-org/app'),
      api('POST', '/repos/my-org/app/pulls/1/comments/2/replies'),
      api('POST', '/repos/my-org/app/actions/runs/3/rerun-failed-jobs'),
      api('POST', '/graphql', { mutations: ['addComment', 'resolveReviewThread'] }),
      api('DELETE', '/user/keys/1'),
    ]) {
      expect(await decideEgressWrite(ID, write)).toEqual({ allow: true })
    }
    const merged = decideEgressWrite(ID, merge())
    expect((await opened()).suggestions, 'a merge offers no Always').toEqual([])
    await answerPermission(task, (await opened()).id, { decision: 'deny' })
    await merged
    await permissionRules.add(ID, 'ask', 'GitHub(label: my-org/*)')
    const labelled = decideEgressWrite(ID, api('POST', '/repos/my-org/app/issues/1/labels'))
    expect((await opened()).reason).toMatch(/^Your Ask rule holds this: GitHub\(label: my-org\/\*\)/)
    await answerPermission(task, (await opened()).id, { decision: 'deny' })
    await labelled
    await permissionRules.add(ID, 'deny', 'GitHub(workflow)')
    expect(await decideEgressWrite(ID, api('POST', '/repos/my-org/app/actions/workflows/3/dispatches'))).toMatchObject({
      allow: false,
      status: 403,
    })
    expect(await pending()).toEqual([])
  })

  it('holds a merge open while the user decides, worded as a merge, and lets it on after Allow', async () => {
    const answer = decideEgressWrite(ID, merge())
    const request = await opened()
    expect(request).toMatchObject({ kind: 'egress', tool_name: 'GitHub', suggestions: [], editable: false })
    expect(request.plain?.actions[0]?.text).toMatch(/^Merge my-org\/app#12 by squash/)
    expect(request.reason).toBe(
      "Merges ask unless your rule allows them. It is not Egress's own PR. From a process Egress started",
    )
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
    grantCall(ID, 'own-merge', { writes: [{ kind: 'merge', repo: 'my-org/app', pr: 12 }], ruled: 'answer' })
    expect(await decideEgressWrite(ID, merge())).toEqual({ allow: true })
    grantCall(ID, 'classified', { writes: [{ kind: 'merge', repo: 'my-org/other', pr: 12 }], ruled: null })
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
    await permissionRules.add(ID, 'allow', 'GitHub(push)')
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

  it('asks in Bypass about a dangerous delete past the 50th ref, and about more deletes than it can check', async () => {
    await sql`UPDATE task SET bypass_until = now() + interval '1 hour' WHERE id = ${ID}`
    const pack = (refs: string[]) => {
      const lines = refs.map((ref) => {
        const to = ref.startsWith('delete ') ? '0' : 'b'
        const line = `${'a'.repeat(40)} ${to.repeat(40)} refs/heads/${ref.replace('delete ', '')}\n`
        return `${(line.length + 4).toString(16).padStart(4, '0')}${line}`
      })
      return Buffer.from(`${lines.join('')}0000`)
    }
    const sent = (refs: string[]) => settleWithBody(push('my-org/app', []), 'pack', pack(refs)) ?? push('my-org/app')
    const plain = Array.from({ length: 50 }, (_, i) => `feat/${String(i)}`)
    expect(await decideEgressWrite(ID, sent([...plain, 'feat/50']))).toEqual({ allow: true })
    for (const [refs, first] of [
      [[...plain, 'delete shared'], 'Delete branch shared on my-org/app, with an open PR by dana'],
      [
        [...plain, 'main'].map((ref) => `delete ${ref}`),
        'Delete a branch on my-org/app, one of more than 50 deletes, too many for Seti to check',
      ],
    ] as const) {
      const answer = decideEgressWrite(ID, sent([...refs]))
      const request = await opened()
      expect(request.plain?.actions.map(({ text }) => text)).toEqual([
        first,
        'Push more than 50 branches and tags to my-org/app',
      ])
      await answerPermission(task, request.id, { decision: 'deny' })
      await expect(answer).resolves.toMatchObject({ allow: false, status: 403 })
    }
  })

  it('asks about a merge once: an Ask rule yields to the answer the user gave the command, not to a standing rule', async () => {
    await permissionRules.add(ID, 'ask', 'GitHub(merge)')
    grantCall(ID, 'answered-merge', { writes: [{ kind: 'merge', repo: 'my-org/app', pr: 12 }], ruled: 'answer' })
    expect(await decideEgressWrite(ID, merge())).toEqual({ allow: true })
    grantCall(ID, 'rule-merge', { writes: [{ kind: 'merge', repo: 'my-org/rule', pr: 12 }], ruled: 'rule' })
    const asked = decideEgressWrite(ID, merge('my-org/rule'))
    expect((await opened()).reason).toMatch(/^Your Ask rule holds this: GitHub\(merge\)/)
    await answerPermission(task, (await opened()).id, { decision: 'deny' })
    await asked
  })

  it('holds a write onto the default or a protected branch as a merge, and any branch where it cannot tell', async () => {
    await permissionRules.add(ID, 'allow', 'GitHub(*)')
    expect(await decideEgressWrite(ID, push('my-org/base', ['feat/x']))).toEqual({ allow: true })
    const contents = (refs: string[], repo = 'my-org/base') => api('PUT', `/repos/${repo}/contents/docs/a.md`, { refs })
    expect(await decideEgressWrite(ID, contents(['feat/x']))).toEqual({ allow: true })
    for (const [write, text] of [
      [push('my-org/base', ['release']), 'Push release to my-org/base'],
      [contents(['HEAD']), 'Commit docs/a.md on the default branch of my-org/base'],
      [contents(['feat/x'], 'my-org/unseen'), 'Commit docs/a.md on feat/x of my-org/unseen'],
      [
        api('POST', '/graphql', { repo: 'my-org/base', refs: ['main'], mutations: ['createCommitOnBranch'] }),
        'Commit to main in my-org/base',
      ],
    ] as const) {
      const held = decideEgressWrite(ID, write)
      const request = await opened()
      expect(request.plain?.actions[0]?.text).toBe(text)
      expect(request.reason).toMatch(/^Merges ask unless your rule allows them/)
      await answerPermission(task, request.id, { decision: 'deny' })
      await held
    }
  })

  it('reads a repository the path names by id by its name, and asks as a merge when it cannot name it', async () => {
    await permissionRules.add(ID, 'allow', 'GitHub(comment: my-org/app)')
    expect(
      await decideEgressWrite(ID, api('POST', '/repositories/123/issues/1/comments', { repo: 'repository 123' })),
    ).toEqual({
      allow: true,
    })
    const named = api('POST', '/repositories/789/issues/1/comments', { repo: 'my-org/app' })
    expect(await decideEgressWrite(ID, named), 'the name the proxy read with the credential').toEqual({ allow: true })
    const unseen = decideEgressWrite(ID, api('POST', '/repositories/456/issues/1/comments', { repo: 'repository 456' }))
    const request = await opened()
    expect(request.reason).toMatch(/^Merges ask unless your rule allows them/)
    expect(request.plain?.actions[0]?.text).toBe('Comment on repository 456#1')
    await answerPermission(task, request.id, { decision: 'deny' })
    await unseen
  })

  it('shows every mutation of a GraphQL write, beside the destructive change it makes', async () => {
    const danger = { kind: 'branch_delete' as const, target: null, detail: 'deleteRef' }
    const answer = decideEgressWrite(ID, api('POST', '/graphql', { mutations: ['addComment', 'deleteRef'], danger }))
    const request = await opened()
    expect(request.plain?.actions.map((action) => action.text)).toEqual([
      'Delete a branch on a repository on GitHub, deleteRef',
      'Add comment, delete ref on GitHub',
    ])
    await answerPermission(task, request.id, { decision: 'deny' })
    await answer
  })

  it("reads a feature push as a push on what GitHub told the write's own credential, though the host cannot see it", async () => {
    await permissionRules.add(ID, 'allow', 'GitHub(*)')
    const told = (isBase: boolean) => ({
      ...push('my-org/hidden', ['feat/x']),
      bases: [{ branch: 'feat/x', base: isBase }],
    })
    expect(await decideEgressWrite(ID, told(false))).toEqual({ allow: true })
    for (const write of [told(true), push('my-org/hidden', ['feat/x'])]) {
      const held = decideEgressWrite(ID, write)
      expect((await opened()).reason).toMatch(/^Merges ask unless your rule allows them/)
      await answerPermission(task, (await opened()).id, { decision: 'deny' })
      await held
    }
  })

  it("lets only a byte-identical retry wait on another write's answer", async () => {
    const write = api('POST', '/graphql', { mutations: ['resolveReviewThread'], digest: 'one' })
    const first = decideEgressWrite(ID, write)
    const request = await opened()
    const other = decideEgressWrite(ID, { ...write, mutations: [], merge: null, digest: 'two' })
    await vi.waitFor(async () => {
      expect(await pending()).toHaveLength(2)
    })
    const retry = decideEgressWrite(ID, write)
    await answerPermission(task, request.id, { decision: 'allow' })
    await expect(first).resolves.toEqual({ allow: true })
    await expect(retry).resolves.toEqual({ allow: true })
    const left = await pending()
    expect(left, 'the other write still waits for its own answer').toHaveLength(1)
    await answerPermission(task, left[0]?.id ?? '', { decision: 'deny' })
    await expect(other).resolves.toMatchObject({ allow: false })
  })
})
