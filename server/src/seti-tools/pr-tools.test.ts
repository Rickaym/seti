import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { PrList, PullRequest, Task } from '@seti/shared'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { messages, tasks } from '../db.js'
import { setPlannerModel } from '../planner.js'
import { prDecorators } from '../pr-decorators.js'
import type * as Prs from '../prs.js'
import { accessDefaults, taskAccess } from '../store/access.js'
import { sshHostStore } from '../store/ssh.js'
import { waitIdle } from '../wait-idle.js'
import { SETI_TOOLS } from './catalog.js'
import { callSetiTool } from './server.js'

const sdk = await vi.hoisted(async () => {
  const fakes = await import('../fake-sdk.js')
  const fake = new fakes.FakeSdk(function* () {
    yield fakes.fakeResult()
  })
  return { query: fake.query }
})

vi.mock('@anthropic-ai/claude-agent-sdk', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  query: sdk.query,
}))

const github = vi.hoisted(() => ({
  list: null as PrList | null,
  details: [] as PullRequest[],
  relabeled: [] as string[],
}))

vi.mock('../prs.js', async (importOriginal) => ({
  ...(await importOriginal<typeof Prs>()),
  listPrs: async () => Promise.resolve(github.list),
  findPr: async (url: string) => Promise.resolve(github.details.find((pr) => pr.url === url) ?? null),
  redeployPreview: async (owner: string, name: string, number: number) => {
    github.relabeled.push(`${owner}/${name}#${String(number)}`)
    return Promise.resolve(false)
  },
}))

vi.mock('../git.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  createWorktree: async () => Promise.resolve(fs.mkdtempSync(path.join(os.tmpdir(), 'seti-tools-worktree-'))),
  removeWorktree: async () => Promise.resolve(),
}))

const tmp = (name: string) => fs.mkdtempSync(path.join(os.tmpdir(), `seti-tools-${name}-`))

let count = 0

async function newCaller(): Promise<Task> {
  const id = `seti-tools-caller-${String(++count)}`
  await tasks.insert({
    id,
    title: `Caller ${String(count)}`,
    repo_id: null,
    cwd: tmp('caller'),
    worktree: false,
    pr_urls: [],
    seti_control: 'full',
    workers: true,
  })
  const task = await tasks.get(id)
  if (task === undefined) {
    throw new Error('caller not stored')
  }
  return task
}

async function call(caller: Task, name: string, args: unknown = {}) {
  const entry = SETI_TOOLS.find((candidate) => candidate.name === name)
  if (entry === undefined) {
    throw new Error(`no tool ${name}`)
  }
  const result = await callSetiTool(entry, caller.id, args)
  const text = result.content.map((block) => block.text).join('')
  return { error: result.isError === true, text, data: () => JSON.parse(text) as unknown }
}

beforeAll(() => {
  setPlannerModel(async () => Promise.reject(new Error('no model in tests')))
})

describe('PR tools', () => {
  const pr: PullRequest = {
    key: 'web-7',
    repo_slug: 'acme/web',
    number: 7,
    title: 'Fix the login form',
    url: 'https://github.com/acme/web/pull/7',
    draft: false,
    author: 'octo',
    head_ref: 'fix-login',
    base_ref: 'main',
    head_oid: 'abc',
    updated_at: '2026-10-01T00:00:00Z',
    review_decision: null,
    mergeable: 'mergeable',
    labels: [],
    ci: 'failure',
    checks: [{ name: 'lint', state: 'failure', detail: 'bad', url: null }],
    unresolved_threads: 2,
    preview: { state: 'none', url: null, commit: null, stale: false },
    preview_host: null,
    tasks: [],
    related: [],
  }

  const far: PullRequest = {
    ...pr,
    key: 'billing-4',
    repo_slug: 'initech/billing',
    number: 4,
    title: 'Round the totals',
    url: 'https://github.com/initech/billing/pull/4',
  }

  beforeAll(() => {
    github.details = [pr, far]
    github.list = {
      viewer: 'octo',
      prs: [pr, far],
      error: null,
      more: 3,
      refreshing: false,
      previews_on: false,
    }
  })

  it('lists, reads and previews open PRs by number or URL', async () => {
    const caller = await newCaller()
    expect((await call(caller, 'list_prs', {})).data()).toMatchObject({
      error: null,
      more_not_listed: 3,
      prs: [{ key: 'web-7', ci: 'failure' }, { key: 'billing-4' }],
    })
    const [listed] = ((await call(caller, 'list_prs', {})).data() as { prs: Record<string, unknown>[] }).prs
    expect(listed).not.toHaveProperty('checks')
    expect(listed).not.toHaveProperty('unresolved_threads')
    expect((await call(caller, 'get_pr', { pr: far.url })).data()).toMatchObject({
      repo: 'initech/billing',
      ci: 'failure',
      checks: [{ name: 'lint' }],
    })
    expect((await call(caller, 'get_pr', { pr: 'web #7' })).data()).toMatchObject({
      unresolved_threads: 2,
      checks: [{ name: 'lint' }],
    })
    expect((await call(caller, 'request_preview', { pr: pr.url })).text).toContain('PR previews are off')
    expect(github.relabeled).toEqual([])
    const dispose = prDecorators.register({ key: 'test.preview', decorate: () => ({}) })
    if (github.list !== null) {
      github.list.previews_on = true
    }
    expect((await call(caller, 'request_preview', { pr: pr.url })).data()).toMatchObject({ relabeled: false })
    dispose()
    expect(github.relabeled).toContain('acme/web#7')
    expect((await call(caller, 'get_pr', { pr: '99' })).text).toContain('No open PR #99')
  })

  it('starts an agent on a PR branch on the caller credentials, with Seti control Self', async () => {
    const caller = await newCaller()
    const started = await call(caller, 'start_agent_from_pr', { pr: 'web-7', instructions: 'Fix lint' })
    expect(started.error).toBe(false)
    const task = await tasks.get((started.data() as { id: string }).id)
    await waitIdle(task?.id ?? '')
    expect(task).toMatchObject({
      sandbox: true,
      seti_control: 'self',
      profile_id: caller.profile_id,
      pr_urls: [pr.url],
    })
    expect(task?.repos).toEqual([])
    const first = await messages.firstAfter(task?.id ?? '', 0, 1)
    expect(JSON.stringify(first[0]?.payload)).toContain('Clone acme/web into your working folder')
    const elsewhere = await call(caller, 'start_agent_from_pr', { pr: far.url, instructions: 'Fix lint' })
    expect(elsewhere.error).toBe(false)
    await waitIdle((elsewhere.data() as { id: string }).id)
  })
})

describe('session import', () => {
  it('refuses when imported agents would get a default-on SSH host the caller has turned off', async () => {
    const caller = await newCaller()
    await sshHostStore.insert('k8s', {
      hostname: '198.51.100.9',
      port: 22,
      user: 'ops',
      key_id: null,
      password_id: null,
      jump: null,
      options: [],
    })
    await accessDefaults.set('ssh', 'k8s', true)
    await taskAccess.set(caller.id, 'ssh', 'k8s', false)
    const refused = await call(caller, 'import_sessions', { sessions: ['terminal session'] })
    expect(refused.error).toBe(true)
    expect(refused.text).toContain('Imported agents would get more than you have')
    expect(refused.text).toContain('SSH k8s')
    await accessDefaults.set('ssh', 'k8s', false)
  })
})
