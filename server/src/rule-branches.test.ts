import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp } from './app.js'
import { tasks } from './db.js'
import { cache } from './redis.js'
import { missingBranches } from './rule-branches.js'
import { userApi } from './test-api.js'

/** The branches GitHub has, as `owner/repo branch`; a repository not listed cannot be read. */
const branches = vi.hoisted(() => new Set(['acme/web main', 'acme/api main', 'acme/api release/2.x']))

vi.mock('./github.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  gh: async (args: string[]) => {
    const [, repo = '', branch = ''] = /^repos\/([^/]+\/[^/]+)\/branches\/(.+)$/.exec(args[1] ?? '') ?? []
    if (branches.has(`${repo} ${decodeURIComponent(branch)}`)) {
      return Promise.resolve(`${decodeURIComponent(branch)}\n`)
    }
    const known = [...branches].some((one) => one.startsWith(`${repo} `))
    return Promise.reject(new Error(known ? 'gh: Branch not found (HTTP 404)' : 'gh: Not Found (HTTP 404)'))
  },
}))

const { sendOk } = userApi(createApp())

await tasks.insert({
  id: 'rule-branches',
  title: 'Knows two repositories',
  repo_id: null,
  cwd: '/tmp',
  worktree: false,
  pr_urls: ['https://github.com/Acme/web/pull/1', 'https://github.com/acme/api/pull/2'],
})

beforeEach(() => {
  vi.spyOn(cache, 'remember').mockImplementation(async (_key, _ttl, load) => load())
})

describe('the branch a merge rule names', () => {
  it('is missing when no repository in scope has it', async () => {
    const rule = 'GitHub(merge: acme/*@production)'
    expect(await missingBranches([rule, 'GitHub(merge: acme/*@main)', 'GitHub(merge: acme/*)'])).toEqual([
      { rule, scope: 'acme/*', branch: 'production' },
    ])
  })

  it('is read as GitHub reads it, and one repository with it is enough', async () => {
    expect(await missingBranches(['GitHub(merge: acme/*@release/2.x)'])).toEqual([])
    expect(await missingBranches(['GitHub(merge: acme/web@refs/heads/main)'])).toEqual([])
    expect(await missingBranches(['GitHub(merge: acme/web@Main)'])).toHaveLength(1)
  })

  it('says nothing where Seti cannot tell', async () => {
    expect(await missingBranches(['GitHub(merge: other/app@main)', 'GitHub(merge: nobody/*@main)'])).toEqual([])
  })

  it('answers the rule editor', async () => {
    const rules = ['GitHub(merge: acme/web@mian)']
    expect(await sendOk('POST', '/permissions/rules/branches', { rules })).toEqual([
      { rule: rules[0], scope: 'acme/web', branch: 'mian' },
    ])
  })
})
