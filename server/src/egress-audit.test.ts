import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { AuditedCall, EgressWrite, PermissionRule } from '@seti/shared'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { endAudited, saveAudited } from './audited-calls.js'
import { sql, tasks } from './db.js'
import { forgetCallGrants, grantCall } from './egress-grants.js'
import { decideEgressWrite } from './egress-write-check.js'
import { answerPermission } from './permission-rules.js'
import { auditedCalls } from './store/audited-calls.js'
import { permissionRequests, permissionRules } from './store/permissions.js'
import { trackToolCalls } from './tool-calls.js'

/** The base branch GitHub gives each PR now; one it does not hold cannot be read. */
const bases = vi.hoisted(() => new Map<string, string>())
const reads = vi.hoisted((): string[] => [])

vi.mock('./github.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  viewerLogin: async () => Promise.resolve('me'),
  gh: async (args: string[]) => {
    const line = args.join(' ')
    const pull = /repos\/(\S+)\/pulls\/(\d+)/.exec(line)
    const base = pull === null ? undefined : bases.get(`${pull[1] ?? ''}#${pull[2] ?? ''}`)
    if (pull !== null) {
      reads.push(line)
    }
    if (base !== undefined) {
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
