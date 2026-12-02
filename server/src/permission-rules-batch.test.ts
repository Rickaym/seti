import type { PermissionRule } from '@seti/shared'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { asAgent } from './access.js'
import { createApp } from './app.js'
import { tasks } from './db.js'
import { addPermissionRules, undoPermissionRules } from './permission-rules.js'
import { auditEvents } from './store/audit.js'
import { permissionRules } from './store/permissions.js'
import { EA_AUTH, USER_AUTH } from './test-auth.js'

const TASK = 'batch-rules-task'
const GMAIL = [
  'mcp__gmail__send_message',
  'mcp__gmail__reply',
  'mcp__gmail__forward',
  'mcp__gmail__create_filter',
  'mcp__gmail__trash_message',
  'mcp__gmail__trash_thread',
  'mcp__gmail__mark_message_spam',
  'mcp__gmail__mark_thread_spam',
  'mcp__gmail__apply_sensitive_message_label',
  'mcp__gmail__apply_sensitive_thread_label',
]

describe('adding a batch of rules', () => {
  const app = createApp()
  const headers = { host: 'localhost', ...USER_AUTH, 'content-type': 'application/json' }
  const path = `/tasks/${TASK}/permissions/rules/batch`

  const send = async (url: string, body: unknown, auth: object = {}) =>
    app.request(`/api${url}`, { method: 'POST', headers: { ...headers, ...auth }, body: JSON.stringify(body) })

  const own = async () => (await permissionRules.list(TASK)).map((rule) => `${rule.behavior} ${rule.rule}`)

  const task = async () => {
    const found = await tasks.get(TASK)
    if (found === undefined) {
      throw new Error('no task')
    }
    return found
  }

  beforeAll(async () => {
    await tasks.insert({ id: TASK, title: 'Batch', repo_id: null, cwd: '/tmp', worktree: false, pr_urls: [] })
  })

  afterAll(async () => {
    await tasks.remove(TASK)
  })

  it('add the ten Gmail tools as allow rules with one request and audit each', async () => {
    const res = await send(path, { behavior: 'allow', rules: GMAIL })
    expect(res.status).toBe(200)
    const made = ((await res.json()) as { data: PermissionRule[] }).data
    expect(made.map((rule) => rule.rule)).toEqual(GMAIL)
    expect(await own()).toEqual(GMAIL.map((rule) => `allow ${rule}`))
    await auditEvents.settled()
    const page = await auditEvents.page({ kind: 'task.permission_rule_added', limit: 50 })
    const audited = page.events.filter((event) => event.subject_id === TASK).map((event) => event.detail.rule)
    expect(new Set(audited)).toEqual(new Set(GMAIL))
  })

  it('skip rules already there and repeats in the paste, and move a rule from ask to allow', async () => {
    const reply = 'mcp__gmail__reply'
    await addPermissionRules(await task(), { behavior: 'ask', rules: [reply] })
    expect(await own()).toContain(`ask ${reply}`)
    const before = (await permissionRules.list(TASK)).length
    const res = await send(path, { behavior: 'allow', rules: [reply, reply, 'mcp__gmail__forward'] })
    expect(res.status).toBe(200)
    const after = await own()
    expect(after).toContain(`allow ${reply}`)
    expect(after).not.toContain(`ask ${reply}`)
    expect(after.filter((rule) => rule === 'allow mcp__gmail__forward')).toHaveLength(1)
    expect(after).toHaveLength(before)
    await auditEvents.settled()
    const removed = await auditEvents.page({ kind: 'task.permission_rule_removed', limit: 5 })
    expect(removed.events.some((event) => event.detail.rule === reply && event.detail.behavior === 'ask')).toBe(true)
  })

  it('keep a review rule beside an allow rule of the same tool', async () => {
    const tool = 'mcp__gmail__trash_thread'
    await addPermissionRules(await task(), { behavior: 'review', rules: [tool] })
    expect(await own()).toEqual(expect.arrayContaining([`allow ${tool}`, `review ${tool}`]))
  })

  it('add nothing when one rule of the batch fails', async () => {
    const before = await own()
    await expect(permissionRules.addMany(TASK, 'deny', ['mcp__gmail__reply', 'Read', 'Bad\0rule'])).rejects.toThrow()
    expect(await own()).toEqual(before)
  })

  it('refuse a batch with an invalid rule as a whole', async () => {
    const before = await own()
    expect((await send(path, { behavior: 'deny', rules: ['Read', 'not a rule!'] })).status).toBe(400)
    expect(await own()).toEqual(before)
  })

  it('refuse the EA and agents', async () => {
    const body = { behavior: 'allow' as const, rules: ['mcp__gmail__get_message'] }
    expect((await send(path, body, EA_AUTH)).status).toBe(403)
    expect((await send('/permissions/rules/batch', body, EA_AUTH)).status).toBe(403)
    const agent = await task()
    await expect(asAgent(agent, async () => addPermissionRules(agent, body))).rejects.toThrow(
      'Agents cannot change permission rules',
    )
    expect(await own()).not.toContain('allow mcp__gmail__get_message')
  })

  it('undo a batch: remove the rules it made and put back the mode it changed', async () => {
    const before = await own()
    const extra = 'mcp__gmail__get_thread'
    const res = await send(path, { behavior: 'deny', rules: ['mcp__gmail__reply', extra] })
    const made = ((await res.json()) as { data: PermissionRule[] }).data
    expect(await own()).toContain('deny mcp__gmail__reply')
    const undo = await send(`/tasks/${TASK}/permissions/rules/undo`, {
      remove: made.map((rule) => rule.id),
      restore: [{ behavior: 'allow', rule: 'mcp__gmail__reply' }],
    })
    expect(undo.status).toBe(200)
    expect(new Set(await own())).toEqual(new Set(before))
    await auditEvents.settled()
    const removed = await auditEvents.page({ kind: 'task.permission_rule_removed', limit: 5 })
    expect(removed.events.some((event) => event.detail.rule === extra)).toBe(true)
  })

  it('undo nothing outside its scope, and refuse the EA and agents', async () => {
    const { rule: global } = await permissionRules.add(null, 'allow', 'mcp__gmail__scope_check')
    const before = await own()
    const body = { remove: [global.id], restore: [] }
    expect((await send(`/tasks/${TASK}/permissions/rules/undo`, body)).status).toBe(200)
    expect(await permissionRules.list(null)).toContainEqual(expect.objectContaining({ id: global.id }))
    expect((await send(`/tasks/${TASK}/permissions/rules/undo`, body, EA_AUTH)).status).toBe(403)
    expect((await send('/permissions/rules/undo', body, EA_AUTH)).status).toBe(403)
    const agent = await task()
    await expect(asAgent(agent, async () => undoPermissionRules(agent, body))).rejects.toThrow(
      'Agents cannot change permission rules',
    )
    expect(await own()).toEqual(before)
    await permissionRules.remove(null, global.id)
  })
})
