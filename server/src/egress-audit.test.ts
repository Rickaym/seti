import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { AuditedCall, EgressWrite, PermissionRule } from '@seti/shared'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { endAudited, saveAudited } from './audited-calls.js'
import { sql, tasks } from './db.js'
import { forgetCallGrants, grantCall } from './egress-grants.js'
import { decideEgressWrite } from './egress-write-check.js'
import { classifyGitHub, settleWithBody } from './egress-writes.js'
import { namedWrites } from './outward-push.js'
import { answerPermission } from './permission-rules.js'
import { auditedCalls } from './store/audited-calls.js'
import { permissionRequests, permissionRules } from './store/permissions.js'
import { trackToolCalls } from './tool-calls.js'

/** The base branch GitHub gives each PR now; one it does not hold cannot be read. */
const bases = vi.hoisted(() => new Map<string, string>())
const reads = vi.hoisted((): string[] => [])
/** The base a PR has once GitHub was asked about it, as when it is pointed elsewhere meanwhile. */
const later = vi.hoisted(() => new Map<string, string>())
/** The branches that are the head of an open PR set to auto-merge, or that GitHub is silent on. */
const heads = vi.hoisted(() => new Map<string, 'auto' | 'silent'>())
/** The branches open PRs merge into. */
const into = vi.hoisted(() => new Set<string>())

/** What GitHub answers of a repository's open PRs, by head or by base; null for another call. */
const pullsOf = vi.hoisted(() => (line: string): string | null => {
  const head = /pulls\?state=open&per_page=30&head=acme%3A(\S+)/.exec(line)?.[1]
  if (head !== undefined) {
    const is = heads.get(decodeURIComponent(head))
    if (is === 'silent') {
      throw new Error('HTTP 502')
    }
    return JSON.stringify(is === 'auto' ? [{ number: 9, auto_merge: { merge_method: 'squash' } }] : [])
  }
  const base = /pulls\?state=open&per_page=1&base=(\S+)/.exec(line)?.[1]
  return base === undefined ? null : `${String(Number(into.has(decodeURIComponent(base))))}\n`
})

vi.mock('./github.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  viewerLogin: async () => Promise.resolve('me'),
  gh: async (args: string[]) => {
    const line = args.join(' ')
    const listed = pullsOf(line)
    if (listed !== null) {
      return Promise.resolve(listed)
    }
    if (line.includes('api graphql')) {
      return Promise.resolve('acme/web 5\n')
    }
    if (line === 'api repos/acme/web') {
      return Promise.resolve(JSON.stringify({ default_branch: 'main' }))
    }
    const pull = /repos\/(\S+)\/pulls\/(\d+)/.exec(line)
    const key = `${pull?.[1] ?? ''}#${pull?.[2] ?? ''}`
    const base = bases.get(key)
    if (pull !== null) {
      reads.push(line)
      bases.set(key, later.get(key) ?? base ?? '')
    }
    if (base !== undefined && base !== '') {
      return Promise.resolve(JSON.stringify({ title: 'Fix the login', state: 'open', base }))
    }
    return line.includes('.default_branch')
      ? Promise.resolve('main\n')
      : Promise.reject(new Error('HTTP 404: Not Found'))
  },
}))

const ID = 'egress-audit'
await tasks.insert({
  id: ID,
  title: 'Merger',
  repo_id: null,
  cwd: mkdtempSync(path.join(tmpdir(), 'seti-egress-audit-')),
  worktree: false,
  pr_urls: [],
})
const task = await tasks.get(ID)
if (task === undefined) {
  throw new Error('the task was not stored')
}

const merge = (number: number, { repo = 'acme/web', auto = false } = {}): EgressWrite => ({
  host: 'api.github.com',
  method: 'PUT',
  path: `/repos/${repo}/pulls/${String(number)}/merge`,
  kind: 'api',
  repo,
  refs: [],
  mutations: [],
  merge: { number, node: null, method: 'squash', auto },
  danger: null,
})

const push = (branch: string): EgressWrite => ({
  ...merge(1),
  host: 'github.com',
  method: 'POST',
  path: '/acme/web.git/git-receive-pack',
  kind: 'push',
  refs: [branch],
  merge: null,
  bases: [{ branch, base: true, own: true }],
})

const add = async (behavior: PermissionRule['behavior'], rule: string, scope: string | null = ID) =>
  permissionRules.add(scope, behavior, rule)

const comment = (digest: string): EgressWrite => ({
  ...merge(1),
  method: 'POST',
  path: '/repos/acme/web/issues/1/comments',
  merge: null,
  digest,
})

/** The write the proxy sends for a request, with its body read. */
const sent = (method: string, url: string, body: unknown): EgressWrite => {
  const read = classifyGitHub('api.github.com', method, url)
  if (read.read) {
    throw new Error('a read')
  }
  const write =
    read.need === null ? read.write : settleWithBody(read.write, read.need, Buffer.from(JSON.stringify(body)))
  if (write === null) {
    throw new Error('a read once its body was read')
  }
  return write
}

const EDIT = 'mutation Edit($input: UpdatePullRequestInput!) { updatePullRequest(input: $input) { clientMutationId } }'

/** `gh pr edit 5 --base <base>` as gh sends it. */
const editBase = (base: string) =>
  sent('POST', '/graphql', { query: EDIT, variables: { input: { pullRequestId: 'PR_5', baseRefName: base } } })

/** The rules that ask for main and production and audit every other merge. */
const setUp = async () => {
  await add('ask', 'GitHub(merge: acme/*@main)', null)
  await add('ask', 'GitHub(merge: acme/*@production)', null)
  await add('audit', 'GitHub(merge: acme/*)', null)
}

const records = async (): Promise<AuditedCall[]> => (await auditedCalls.list({ seen: true, limit: 50 })).calls

/** The reason of the request the write waits on, which is then denied. */
async function askedWhy(write: EgressWrite): Promise<string | null> {
  const answer = decideEgressWrite(ID, write)
  await vi.waitFor(async () => {
    expect(await permissionRequests.pending(ID)).toHaveLength(1)
  })
  const [request] = await permissionRequests.pending(ID)
  if (request === undefined || task === undefined) {
    throw new Error('no request')
  }
  await answerPermission(task, request.id, { decision: 'deny' })
  await expect(answer).resolves.toMatchObject({ allow: false })
  return request.reason
}

beforeEach(() => {
  bases.clear()
  later.clear()
  heads.clear()
  into.clear()
  reads.length = 0
})

afterEach(async () => {
  forgetCallGrants(ID)
  for (const scope of [null, ID]) {
    for (const rule of await permissionRules.list(scope)) {
      await permissionRules.remove(scope, rule.id)
    }
  }
  await sql`DELETE FROM audited_call`
  await sql`UPDATE task SET bypass_until = NULL WHERE id = ${ID}`
  vi.restoreAllMocks()
})

describe('a merge the audit rules name', () => {
  it('goes through once saved, with its PR, branch and rule, and one into main or production asks', async () => {
    await setUp()
    bases.set('acme/web#1', 'develop').set('acme/web#2', 'main').set('acme/web#3', 'production')
    expect(await decideEgressWrite(ID, merge(1))).toEqual({ allow: true })
    expect(await records()).toEqual([
      expect.objectContaining({
        task_id: ID,
        task_title: 'Merger',
        summary: 'Merge acme/web#1',
        branch: 'develop',
        rule: 'GitHub(merge: acme/*)',
        rule_global: true,
        rule_now: 'audit',
        prs: [expect.objectContaining({ repo: 'acme/web', number: 1, title: 'Fix the login' })],
      }),
    ])
    expect(await askedWhy(merge(2))).toMatch(/^Your Ask rule holds this: GitHub\(merge: acme\/\*@main\)/)
    expect(await askedWhy(merge(3))).toMatch(/^Your Ask rule holds this: GitHub\(merge: acme\/\*@production\)/)
    expect(await records()).toHaveLength(1)
  })

  it('asks when GitHub does not say the branch, and when the merge comes later by itself', async () => {
    await setUp()
    expect(await askedWhy(merge(9))).toMatch(/names a branch, and GitHub did not say which one this merges into/)
    bases.set('acme/web#1', 'develop')
    expect(await askedWhy(merge(1, { auto: true }))).toMatch(/names a branch, and GitHub did not say/)
    expect(await records()).toEqual([])
  })

  it('reads the branch again each time, so a PR pointed at main since asks', async () => {
    await setUp()
    bases.set('acme/web#1', 'develop')
    expect(await decideEgressWrite(ID, merge(1))).toEqual({ allow: true })
    bases.set('acme/web#1', 'main')
    expect(await askedWhy(merge(1))).toMatch(/^Your Ask rule holds this: GitHub\(merge: acme\/\*@main\)/)
  })

  it('reads the branch of a push from the push', async () => {
    await setUp()
    expect(await askedWhy(push('main'))).toMatch(/^Your Ask rule holds this: GitHub\(merge: acme\/\*@main\)/)
    expect(await decideEgressWrite(ID, push('release'))).toEqual({ allow: true })
    expect(await records()).toEqual([expect.objectContaining({ branch: 'release', prs: [] })])
  })

  it('leaves other repositories alone, and asks GitHub for a branch only when a rule names one', async () => {
    await setUp()
    bases.set('other/app#1', 'develop')
    expect(await askedWhy(merge(1, { repo: 'other/app' }))).toMatch(/^Merges ask|^Writes outside/)
    expect(await records()).toEqual([])
  })

  it('orders Deny over Ask over Audit over Allow, global and per agent', async () => {
    bases.set('acme/web#1', 'develop')
    await add('allow', 'GitHub(merge: acme/web)')
    await add('audit', 'GitHub(merge: acme/web@develop)', null)
    expect(await decideEgressWrite(ID, merge(1))).toEqual({ allow: true })
    expect(await records()).toHaveLength(1)
    await add('ask', 'GitHub(merge: acme/*)', null)
    expect(await askedWhy(merge(1))).toMatch(/^Your Ask rule holds this/)
    await add('deny', 'GitHub(merge)')
    expect(await decideEgressWrite(ID, merge(1))).toMatchObject({ allow: false, status: 403 })
    expect(await records()).toHaveLength(1)
  })

  it('saves what Bypass lets through', async () => {
    await setUp()
    bases.set('acme/web#1', 'develop')
    await sql`UPDATE task SET bypass_until = ${new Date(Date.now() + 3_600_000).toISOString()} WHERE id = ${ID}`
    expect(await decideEgressWrite(ID, merge(1))).toEqual({ allow: true })
    expect(await records()).toHaveLength(1)
  })

  it('asks when the record cannot be written', async () => {
    await setUp()
    bases.set('acme/web#1', 'develop')
    vi.spyOn(process.stderr, 'write').mockReturnValue(true)
    vi.spyOn(auditedCalls, 'insert').mockRejectedValue(new Error('disk full'))
    expect(await askedWhy(merge(1))).toMatch(/could not/i)
    expect(await records()).toEqual([])
  })
})

describe('an ordinary write a rule holds, named by a command nobody answered', () => {
  const COMMAND = 'gh pr comment 1 -R acme/web -b one'
  const open = async (ruled: 'answer' | 'rule' | null) => {
    grantCall(ID, 'call-1', { writes: await namedWrites(task, COMMAND, '/tmp'), ruled })
  }

  it.each(['GitHub(comment: acme/*)', 'GitHub(*)'])('is saved by Audit %s', async (rule) => {
    await add('audit', rule)
    await open(null)
    expect(await decideEgressWrite(ID, comment('one'))).toEqual({ allow: true })
    expect(await records()).toEqual([expect.objectContaining({ summary: 'Comment on acme/web#1', rule })])
  })

  it('is saved for a push and a pull request change too', async () => {
    await add('audit', 'GitHub(push: acme/*)')
    await add('audit', 'GitHub(pr: acme/*)')
    grantCall(ID, 'call-1', { writes: [{ kind: 'push', repo: 'acme/web' }], ruled: 'rule' })
    grantCall(ID, 'call-2', { writes: [{ kind: 'pr', repo: 'acme/web' }], ruled: null })
    expect(await decideEgressWrite(ID, { ...push('feat'), bases: [{ branch: 'feat', base: false }] })).toEqual({
      allow: true,
    })
    expect(await decideEgressWrite(ID, sent('PATCH', '/repos/acme/web/pulls/1', { title: 'x' }))).toEqual({
      allow: true,
    })
    expect(await records()).toHaveLength(2)
  })

  it('asks under Ask, and once when the user answered the command', async () => {
    await add('ask', 'GitHub(comment: acme/*)')
    await open(null)
    expect(await askedWhy(comment('one'))).toMatch(/^Your Ask rule holds this: GitHub\(comment: acme\/\*\)/)
    await open('answer')
    expect(await decideEgressWrite(ID, comment('two'))).toEqual({ allow: true })
    expect(await permissionRequests.pending(ID)).toEqual([])
  })
})

describe('a merge that would reach another branch than the one saved', () => {
  it('asks for a merge into the head of a pull request set to auto-merge, or one GitHub is silent on', async () => {
    await setUp()
    bases.set('acme/web#5', 'feature-y')
    heads.set('feature-y', 'auto')
    expect(await askedWhy(merge(5))).toMatch(/names a branch, and GitHub did not say which one this merges into/)
    heads.set('feature-y', 'silent')
    expect(await askedWhy(merge(5))).toMatch(/names a branch, and GitHub did not say/)
    expect(await records()).toEqual([])
    heads.clear()
    expect(await decideEgressWrite(ID, merge(5))).toEqual({ allow: true })
  })

  it('reads the branch again once the record is saved, and asks when it moved to main', async () => {
    await setUp()
    bases.set('acme/web#5', 'develop')
    later.set('acme/web#5', 'main')
    expect(await askedWhy(merge(5))).toMatch(/^Your Ask rule holds this: GitHub\(merge: acme\/\*@main\)/)
    expect(await records()).toEqual([expect.objectContaining({ branch: 'develop', state: 'stopped' })])
    bases.set('acme/web#6', 'develop')
    later.set('acme/web#6', 'other')
    expect(await askedWhy(merge(6))).toMatch(/^The branch this merges into changed/)
  })

  it.each<[string, () => EgressWrite]>([
    ['a base set through REST', () => sent('PATCH', '/repos/acme/web/pulls/5', { base: 'main' })],
    ['gh pr edit --base', () => editBase('main')],
    ['a branch renamed', () => sent('POST', '/repos/acme/web/branches/develop/rename', { new_name: 'main' })],
    ['a new default branch', () => sent('PATCH', '/repos/acme/web', { default_branch: 'develop' })],
    ['a deleted branch PRs merge into', () => ({ ...push('delete develop'), bases: [] })],
  ])('asks for %s while a merge rule names a branch', async (_name, write) => {
    into.add('develop')
    await add('audit', 'GitHub(pr: acme/*)')
    await add('allow', 'GitHub(write: acme/*)')
    await add('allow', 'GitHub(push: acme/*)')
    expect(await decideEgressWrite(ID, write()), 'with no such rule').toEqual({ allow: true })
    await setUp()
    expect(await askedWhy(write())).toMatch(/names a branch, and this may change where a pull request merges/)
  })

  it('lets a base the user answered at the shell change, other edits and other deletes go', async () => {
    await setUp()
    await add('allow', 'GitHub(pr: acme/*)')
    await add('allow', 'GitHub(push: acme/*)')
    expect(await decideEgressWrite(ID, sent('PATCH', '/repos/acme/web/pulls/5', { title: 'x' }))).toEqual({
      allow: true,
    })
    expect(await decideEgressWrite(ID, { ...push('delete feat'), bases: [] })).toEqual({ allow: true })
    const writes = await namedWrites(task, 'gh pr edit 5 -R acme/web --base main', '/tmp')
    grantCall(ID, 'call-1', { writes, ruled: 'answer' })
    expect(await decideEgressWrite(ID, editBase('main'))).toEqual({ allow: true })
  })
})

describe('a merge in a repository GitHub did not name', () => {
  const unnamed = () =>
    sent('POST', '/graphql', {
      query: 'mutation { mergeBranch(input: {repositoryId: "R_1", base: "main", head: "x"}) { clientMutationId } }',
    })

  it.each(['ask', 'deny'] as const)('asks while a scoped %s merge rule exists', async (behavior) => {
    await add('audit', 'GitHub(merge)')
    expect(await decideEgressWrite(ID, unnamed()), 'with no such rule').toEqual({ allow: true })
    await add(behavior, 'GitHub(merge: acme/web)', null)
    expect(await askedWhy(unnamed())).toMatch(/names a repository, and GitHub did not say which one this merges in/)
    expect(await records()).toHaveLength(1)
  })
})

describe('two writes of one command', () => {
  const COMMAND = 'gh pr comment 1 -R acme/web -b one; gh pr comment 1 -R acme/web -b two'
  const seen = async () => {
    const ids = (await records()).map((record) => record.id)
    await auditedCalls.see(sql, { ids })
  }

  it('puts a record already seen back in the list, and leaves it be for the same write again', async () => {
    await add('audit', 'GitHub(comment: acme/*)')
    grantCall(ID, 'call-1', { writes: await namedWrites(task, COMMAND, '/tmp'), ruled: 'rule' })
    const rule = { text: 'Bash(gh pr comment:*)', taskId: null }
    const shell = { command: COMMAND, cwd: '/tmp' }
    await saveAudited(task, { tool: 'Bash', callId: 'call-1', input: { command: COMMAND }, rule, shell })
    await decideEgressWrite(ID, comment('one'))
    await seen()
    await decideEgressWrite(ID, comment('one'))
    expect((await records()).map((record) => record.seen_at === null)).toEqual([false])
    await decideEgressWrite(ID, comment('two'))
    expect((await records()).map((record) => record.seen_at === null)).toEqual([true])
  })

  it('makes a record of each comment when the command itself has none', async () => {
    await add('audit', 'GitHub(comment: acme/*)')
    grantCall(ID, 'call-1', { writes: await namedWrites(task, COMMAND, '/tmp'), ruled: null })
    await decideEgressWrite(ID, comment('one'))
    await decideEgressWrite(ID, comment('one'))
    await decideEgressWrite(ID, comment('two'))
    expect(await records()).toHaveLength(2)
  })
})

describe('one merge the shell and the hold both see', () => {
  const COMMAND = 'gh pr merge 1 -R acme/web --squash'
  const openCall = (callId: string) => {
    trackToolCalls(ID, [
      {
        v: 1,
        type: 'tool.started',
        thread: '',
        call: {
          callId,
          kind: 'shell',
          name: 'Bash',
          input: { command: COMMAND },
          shell: { action: 'run', command: COMMAND },
        },
      },
    ])
  }

  it('makes one record, which gains the branch', async () => {
    await setUp()
    bases.set('acme/web#1', 'develop')
    openCall('call-1')
    grantCall(ID, 'call-1', { writes: [{ kind: 'merge', repo: 'acme/web', pr: 1 }], ruled: 'rule' })
    const shell = { command: COMMAND, cwd: '/tmp' }
    const rule = { text: 'Bash(gh pr merge:*)', taskId: null }
    await saveAudited(task, { tool: 'Bash', callId: 'call-1', input: { command: COMMAND }, rule, shell })
    expect(await decideEgressWrite(ID, merge(1))).toEqual({ allow: true })
    const [record, ...more] = await records()
    expect(more).toEqual([])
    expect(record).toMatchObject({ tool_name: 'Bash', branch: 'develop', state: 'running' })
    expect(record?.prs.map((pr) => pr.number)).toEqual([1])
    await endAudited(ID, 'call-1', 'done')
    expect((await records())[0]).toMatchObject({ state: 'done' })
  })

  it('makes none for a merge the user answered at the shell', async () => {
    await setUp()
    bases.set('acme/web#1', 'develop')
    openCall('call-2')
    grantCall(ID, 'call-2', { writes: [{ kind: 'merge', repo: 'acme/web', pr: 1 }], ruled: 'answer' })
    expect(await decideEgressWrite(ID, merge(1))).toEqual({ allow: true })
    expect(await records()).toEqual([])
  })

  it('keeps asking about main when an audit rule let the command run', async () => {
    await setUp()
    bases.set('acme/web#1', 'main')
    openCall('call-3')
    grantCall(ID, 'call-3', { writes: [{ kind: 'merge', repo: 'acme/web', pr: 1 }], ruled: 'rule' })
    expect(await askedWhy(merge(1))).toMatch(/^Your Ask rule holds this: GitHub\(merge: acme\/\*@main\)/)
  })
})
