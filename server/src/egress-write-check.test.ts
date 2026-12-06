import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { EgressWrite, TaskInput } from '@seti/shared'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { sql, tasks } from './db.js'
import { decideEgressWrite, tellEgressAnswersWith } from './egress-write-check.js'
import { answerPermission } from './permission-rules.js'
import { permissionRequests, permissionRules } from './store/permissions.js'

const told = vi.hoisted(() => [] as TaskInput[])

vi.mock('./github.js', () => ({
  viewerLogin: async () => Promise.resolve('me'),
  gh: async () => Promise.resolve('my-org\n'),
}))

tellEgressAnswersWith(async (_taskId, input) => {
  told.push(input)
  return Promise.resolve()
})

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

const push = (repo: string, over: Partial<EgressWrite> = {}): EgressWrite => ({
  host: 'github.com',
  method: 'POST',
  path: `/${repo}.git/git-receive-pack`,
  kind: 'push',
  repo,
  refs: ['feat/x'],
  ...over,
})

const pending = async () => permissionRequests.pending(ID)
const audited = async (kind: string) =>
  (
    await sql<
      { detail: string }[]
    >`SELECT detail::text AS detail FROM audit_event WHERE kind = ${kind} AND subject_id = ${ID}`
  ).map((row) => JSON.parse(row.detail) as Record<string, unknown>)

afterEach(async () => {
  for (const request of await pending()) {
    await answerPermission(task, request.id, { decision: 'deny' })
  }
  for (const rule of await permissionRules.list(ID)) {
    await permissionRules.remove(ID, rule.id)
  }
  await sql`UPDATE task SET bypass_until = NULL WHERE id = ${ID}`
  told.length = 0
})

describe('a GitHub write from a process of the agent', () => {
  it('is refused at once and asked about once in plain words, and Allow lets it through once', async () => {
    const answer = await decideEgressWrite(ID, push('acme/web'))
    expect(answer).toMatchObject({ allow: false, status: 403, reason: 'Seti asked the user about this push' })
    await vi.waitFor(async () => {
      expect(await pending()).toHaveLength(1)
    })
    await decideEgressWrite(ID, push('acme/web'))
    const [request] = await pending()
    expect(await pending(), 'a retry raises no second request').toHaveLength(1)
    expect(request).toMatchObject({
      kind: 'egress',
      tool_name: 'GitHub',
      caution: 'write',
      suggestions: [],
      editable: false,
    })
    expect(request?.plain).toMatchObject({
      actions: [{ text: 'Push feat/x to acme/web' }],
      quick: false,
      accounted: false,
    })
    expect(await audited('task.egress_write_held')).toEqual([
      expect.objectContaining({ host: 'github.com', repo: 'acme/web', kind: 'push', refs: ['feat/x'] }),
    ])
    await answerPermission(task, request?.id ?? '', { decision: 'allow' })
    await vi.waitFor(() => {
      expect(told).toEqual([expect.objectContaining({ kind: 'allowed', subject: 'Push feat/x to acme/web' })])
    })
    expect(await decideEgressWrite(ID, push('acme/web'))).toEqual({ allow: true })
    expect(await audited('task.egress_write_allowed')).toHaveLength(1)
    expect(await decideEgressWrite(ID, push('acme/web')), 'Allow once is used up').toMatchObject({ allow: false })
    await vi.waitFor(async () => {
      expect(await pending()).toHaveLength(1)
    })
  })

  it("tells the agent the user's Deny", async () => {
    await decideEgressWrite(
      ID,
      push('acme/web', {
        host: 'api.github.com',
        method: 'PUT',
        kind: 'api',
        path: '/repos/acme/web/pulls/1/merge',
        refs: [],
      }),
    )
    await vi.waitFor(async () => {
      expect(await pending()).toHaveLength(1)
    })
    const [request] = await pending()
    expect(request?.plain?.actions[0]?.text).toBe('Merge acme/web#1')
    await answerPermission(task, request?.id ?? '', { decision: 'deny', message: 'not from a script' })
    await vi.waitFor(() => {
      expect(told).toEqual([expect.objectContaining({ kind: 'denied', subject: 'Merge acme/web#1' })])
    })
    expect(told[0]?.body).toContain('not from a script')
  })

  it("passes on the user's PushTo rule, and in Bypass inside the user's organisations only", async () => {
    await permissionRules.add(ID, 'allow', 'PushTo(acme)')
    expect(await decideEgressWrite(ID, push('acme/web'))).toEqual({ allow: true })
    expect(await decideEgressWrite(ID, push('my-org/app'))).toMatchObject({ allow: false })
    await vi.waitFor(async () => {
      expect(await pending()).toHaveLength(1)
    })
    await answerPermission(task, (await pending())[0]?.id ?? '', { decision: 'deny' })
    const until = new Date(Date.now() + 60 * 60 * 1000).toISOString()
    await sql`UPDATE task SET bypass_until = ${until} WHERE id = ${ID}`
    expect(await decideEgressWrite(ID, push('my-org/app'))).toEqual({ allow: true })
    expect(await decideEgressWrite(ID, push('other/app')), 'Bypass still asks outside them').toMatchObject({
      allow: false,
    })
  })
})
