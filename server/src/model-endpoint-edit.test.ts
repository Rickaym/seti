import { randomUUID } from 'node:crypto'
import { modelEndpointEdit, type ModelEndpoint, type Task } from '@seti/shared'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { asAgent } from './access.js'
import { createApp } from './app.js'
import type * as AwsAccess from './aws-access.js'
import { connectionValue } from './connection-values.js'
import { sql, tasks } from './db.js'
import { editEndpoint } from './model-endpoint-edit.js'
import { proxyGrant } from './proxy-grant.js'
import type * as ProxyOwner from './proxy-owner.js'
import { proxyConnections } from './proxy-owner.js'
import { auditEvents } from './store/audit.js'
import { connectionRows } from './store/connections.js'
import { EA_AUTH, USER_AUTH } from './test-auth.js'
import { clearConnections } from './test-connections.js'

vi.mock('./aws-access.js', async (importOriginal) => ({
  ...(await importOriginal<typeof AwsAccess>()),
  sandboxed: vi.fn().mockResolvedValue(true),
}))
vi.mock('./proxy-owner.js', async (importOriginal) => ({
  ...(await importOriginal<typeof ProxyOwner>()),
  proxyConnections: vi.fn().mockResolvedValue(true),
}))

const app = createApp()
const BASE = { host: '127.0.0.1:3006', origin: 'http://127.0.0.1:3006', 'content-type': 'application/json' }
const OLD_HOST = 'llm.lab.example'
const NEW_HOST = 'gpu.lab.example'
const KEY = `endpoint-key-${randomUUID()}`
const NEW_KEY = `endpoint-key-${randomUUID()}`
const ADD = { name: 'lab', base_url: `https://${OLD_HOST}/v1`, model: 'qwen-32b', key: KEY, context_k: 64 }
const EDIT = { name: 'lab', base_url: `https://${OLD_HOST}/v1`, model: 'qwen-32b', context_k: 64, images: false }

const send = async (auth: Record<string, string>, method: string, url: string, body?: object) =>
  app.request(`/api/runtimes${url}`, {
    method,
    headers: { ...BASE, ...auth },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })

async function edit(body: object): Promise<{ status: number; text: string; endpoint: ModelEndpoint | undefined }> {
  const response = await send(USER_AUTH, 'PUT', '/endpoints/lab', body)
  const text = await response.text()
  const parsed = JSON.parse(text) as { data?: ModelEndpoint }
  return { status: response.status, text, endpoint: parsed.data }
}

async function agentOn(model: string, archived = false): Promise<Task> {
  const id = randomUUID()
  await tasks.insert({ id, title: `On ${model}`, repo_id: null, cwd: '/tmp', worktree: false, pr_urls: [] })
  await sql`UPDATE task SET runtime = 'codex', requested_model = ${model},
    archived_at = ${archived ? new Date().toISOString() : null} WHERE id = ${id}`
  const task = await tasks.get(id)
  if (task === undefined) {
    throw new Error('not stored')
  }
  return task
}

const keyRow = async (name = 'endpoint_lab') => {
  const row = await connectionRows.byName(name)
  if (row === undefined) {
    throw new Error(`no connection ${name}`)
  }
  return row
}

beforeEach(async () => {
  await sql`DELETE FROM model_endpoint`
  await clearConnections()
  await sql`UPDATE task SET archived_at = ${new Date().toISOString()} WHERE requested_model LIKE 'custom:lab%'`
  expect((await send(USER_AUTH, 'POST', '/endpoints', ADD)).status).toBe(200)
  vi.mocked(proxyConnections).mockClear()
})

afterAll(async () => {
  await sql`DELETE FROM model_endpoint`
  await clearConnections()
})

describe('editing a custom endpoint', () => {
  it('belongs to the user alone: the EA and agents are refused', async () => {
    expect((await send(EA_AUTH, 'PUT', '/endpoints/lab', { ...EDIT, model: 'other' })).status).toBe(403)
    const agent = { id: randomUUID(), title: 'Asker', seti_control: 'full' as const }
    const request = modelEndpointEdit.parse({ ...EDIT, model: 'other' })
    await expect(asAgent(agent, async () => editEndpoint('lab', request))).rejects.toThrow(/Agents cannot/)
    expect((await edit({ ...EDIT, base_url: 'http://llm.lab.example/v1' })).status).toBe(400)
    const status = (await (await send(USER_AUTH, 'GET', '')).json()) as { data: { endpoints: ModelEndpoint[] } }
    expect(status.data.endpoints[0]).toMatchObject({ model: 'qwen-32b', base_url: `https://${OLD_HOST}/v1` })
  })

  it('keeps the key when none is given, and never returns or audits it', async () => {
    const changed = await edit({ ...EDIT, model: 'qwen-72b', context_k: 128, images: true, key: '' })
    expect(changed.status).toBe(200)
    expect(changed.endpoint).toMatchObject({ model: 'qwen-72b', context_k: 128, images: true, agents: 0 })
    expect(await connectionValue(await keyRow())).toBe(KEY)
    const entry = await auditEvents.latest('system.runtime_changed')
    expect(entry?.summary).toBe('Changed the custom endpoint lab: model, context, images')
    expect(entry?.detail).toMatchObject({ key_changed: false, model: 'qwen-72b' })
    expect(JSON.stringify([entry, changed.text])).not.toContain(KEY)
  })

  it('replaces the key when one is given, recording only that it changed', async () => {
    const changed = await edit({ ...EDIT, key: NEW_KEY })
    expect(changed.status).toBe(200)
    expect(changed.text).not.toContain(NEW_KEY)
    expect(await connectionValue(await keyRow())).toBe(NEW_KEY)
    const entry = await auditEvents.latest('system.runtime_changed')
    expect(entry?.summary).toBe('Changed the custom endpoint lab: key')
    expect(entry?.detail).toMatchObject({ key_changed: true })
    const all = await sql`SELECT summary, detail FROM audit_event ORDER BY id DESC LIMIT 10`
    expect(JSON.stringify(all)).not.toContain(NEW_KEY)
  })

  it('moves a new host into the connection and the running agents on it, the old one out', async () => {
    const on = await agentOn('custom:lab')
    const other = await agentOn('gpt-5.5')
    expect((await proxyGrant(on)).grant.endpointHost).toBe(OLD_HOST)
    const moved = await edit({ ...EDIT, base_url: `https://${NEW_HOST}/v2` })
    expect(moved.endpoint).toMatchObject({ base_url: `https://${NEW_HOST}/v2`, agents: 1 })
    const row = await keyRow()
    expect(row.hosts).toEqual([NEW_HOST])
    expect(await connectionValue(row)).toBe(KEY)
    const { grant } = await proxyGrant(on)
    expect(grant.endpointHost).toBe(NEW_HOST)
    expect(grant.connections.flatMap((each) => each.hosts)).not.toContain(OLD_HOST)
    const handed = vi.mocked(proxyConnections).mock.calls
    expect(handed.map(([id]) => id)).toEqual([on.id])
    expect(handed[0]?.[1].endpointHost).toBe(NEW_HOST)
    expect(handed[0]?.[1].connections.find((each) => each.name === 'endpoint_lab')?.hosts).toEqual([NEW_HOST])
    expect((await proxyGrant(other)).grant.connections.flatMap((each) => each.hosts)).not.toContain(NEW_HOST)
    const entry = await auditEvents.latest('system.runtime_changed')
    expect(entry?.detail).toMatchObject({ host: NEW_HOST, previous_host: OLD_HOST, key_changed: false })
  })

  it('leaves running agents alone when only the path changes', async () => {
    await agentOn('custom:lab')
    expect((await edit({ ...EDIT, base_url: `https://${OLD_HOST}/v2` })).status).toBe(200)
    expect(vi.mocked(proxyConnections)).not.toHaveBeenCalled()
  })

  it('refuses a rename while an agent runs on it, and renames its connection once none does', async () => {
    const on = await agentOn('custom:lab')
    await agentOn('custom:lab', true)
    const refused = await edit({ ...EDIT, name: 'lab_two' })
    expect(refused.status).toBe(409)
    const { error } = JSON.parse(refused.text) as { error: { title: string } }
    expect(error.title).toBe(`Keep the name lab while agents or roles run on it: "${on.title}"`)
    expect(await connectionRows.byName('endpoint_lab')).toBeDefined()
    await sql`UPDATE task SET archived_at = ${new Date().toISOString()} WHERE id = ${on.id}`
    const renamed = await send(USER_AUTH, 'PUT', '/endpoints/lab', { ...EDIT, name: 'lab_two' })
    expect(renamed.status).toBe(200)
    const row = await keyRow('endpoint_lab_two')
    expect(row).toMatchObject({ env: 'ENDPOINT_LAB_TWO', hosts: [OLD_HOST] })
    expect(await connectionValue(row)).toBe(KEY)
    expect(await connectionRows.byName('endpoint_lab')).toBeUndefined()
    expect((await send(USER_AUTH, 'PUT', '/endpoints/lab', EDIT)).status).toBe(404)
  })
})
