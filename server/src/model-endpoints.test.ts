import { randomUUID } from 'node:crypto'
import {
  CODEX_SETTINGS_DEFAULTS,
  modelEndpointInput,
  type ModelEndpoint,
  type RuntimesStatus,
  type Task,
} from '@seti/shared'
import { afterAll, describe, expect, it } from 'vitest'
import { asAgent } from './access.js'
import { createApp } from './app.js'
import { taskConnections } from './connection-egress.js'
import { sql, tasks } from './db.js'
import { addEndpoint } from './model-endpoints.js'
import { proxyGrant } from './proxy-grant.js'
import { pickedRuntime } from './runtime-offers.js'
import { auditEvents } from './store/audit.js'
import { codexSettings } from './store/codex-settings.js'
import { connectionRows } from './store/connections.js'
import { EA_AUTH, USER_AUTH } from './test-auth.js'
import { clearConnections } from './test-connections.js'

const app = createApp()
const BASE = { host: '127.0.0.1:3006', origin: 'http://127.0.0.1:3006', 'content-type': 'application/json' }
const HOST = 'llm.onprem.example'
const KEY = `endpoint-key-${randomUUID()}`
const INPUT = { name: 'onprem', base_url: `https://${HOST}/v1/`, model: 'gemma-31b', key: KEY, context_k: 64 }

const send = async (auth: Record<string, string>, method: string, url: string, body?: object) =>
  app.request(`/api/runtimes${url}`, {
    method,
    headers: { ...BASE, ...auth },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })

async function agentOn(model: string): Promise<Task> {
  const id = randomUUID()
  await tasks.insert({ id, title: `On ${model}`, repo_id: null, cwd: '/tmp', worktree: false, pr_urls: [] })
  await sql`UPDATE task SET runtime = 'codex', requested_model = ${model} WHERE id = ${id}`
  const task = await tasks.get(id)
  if (task === undefined) {
    throw new Error('not stored')
  }
  return task
}

afterAll(async () => {
  await sql`DELETE FROM model_endpoint`
  await clearConnections()
  await codexSettings.set(CODEX_SETTINGS_DEFAULTS)
})

describe('the endpoint a user adds', () => {
  it('takes only an https base URL on its default port under a host name', () => {
    const problem = (base_url: string) =>
      modelEndpointInput.safeParse({ ...INPUT, base_url }).error?.issues[0]?.message ?? null
    expect(modelEndpointInput.parse(INPUT).base_url).toBe(`https://${HOST}/v1`)
    expect(problem('http://llm.example.com/v1')).toMatch(/https on its default port/)
    expect(problem('https://llm.example.com:8000/v1')).toMatch(/https on its default port/)
    expect(problem('https://10.0.0.5/v1')).toMatch(/host name/)
    expect(problem('https://user:pw@llm.example.com/v1')).toMatch(/login/)
    expect(modelEndpointInput.parse({ ...INPUT, context_k: undefined }).context_k).toBe(32)
  })

  it('belongs to the user alone: the EA and agents are refused', async () => {
    const ea = await send(EA_AUTH, 'POST', '/endpoints', INPUT)
    expect(ea.status).toBe(403)
    const agent = { id: randomUUID(), title: 'Asker', seti_control: 'full' as const }
    await expect(asAgent(agent, async () => addEndpoint(modelEndpointInput.parse(INPUT)))).rejects.toThrow(
      /Agents cannot/,
    )
    expect(await connectionRows.byName('endpoint_onprem')).toBeUndefined()
  })

  it('keeps the key in a connection of its own that no credential carries, audited without it', async () => {
    const added = await send(USER_AUTH, 'POST', '/endpoints', INPUT)
    expect(added.status).toBe(200)
    const text = await added.text()
    expect(text).not.toContain(KEY)
    const { data } = JSON.parse(text) as { data: ModelEndpoint }
    expect(data).toMatchObject({ name: 'onprem', model: 'gemma-31b', context_k: 64, images: false })
    const row = await connectionRows.byName('endpoint_onprem')
    expect(row?.hosts).toEqual([HOST])
    expect(await connectionRows.profilesOf(row?.id ?? '')).toEqual([])
    const changed = await auditEvents.latest('system.runtime_changed')
    const created = await auditEvents.latest('system.connection_created')
    expect(changed?.summary).toBe('Added the custom endpoint onprem for the model gemma-31b')
    expect(changed?.detail).toMatchObject({ endpoint: 'onprem', host: HOST, connection: 'endpoint_onprem' })
    expect(JSON.stringify([changed, created])).not.toContain(KEY)
  })

  it('reaches its host and key only for agents that run on its model', async () => {
    const custom = await agentOn('custom:onprem')
    const openai = await agentOn('gpt-5.5')
    expect((await taskConnections(custom)).map((row) => row.name)).toContain('endpoint_onprem')
    expect((await taskConnections(openai)).map((row) => row.name)).not.toContain('endpoint_onprem')
    const mine = (await proxyGrant(custom)).grant
    expect(mine.endpointHost).toBe(HOST)
    expect(mine.connections.find((each) => each.hosts.includes(HOST))?.name).toBe('endpoint_onprem')
    const theirs = (await proxyGrant(openai)).grant
    expect(theirs.endpointHost).toBeUndefined()
    expect(theirs.connections.some((each) => each.hosts.includes(HOST))).toBe(false)
  })

  it('is offered after the proven models, marked custom, once Codex runs', async () => {
    await codexSettings.set({ ...CODEX_SETTINGS_DEFAULTS, enabled: true, program: process.execPath })
    expect(await pickedRuntime({ model: 'custom:onprem' })).toBe('codex')
    const status = (await (await send(USER_AUTH, 'GET', '')).json()) as { data: RuntimesStatus }
    expect(status.data.endpoints.map((each) => each.name)).toEqual(['onprem'])
    const ea = (await (await send(EA_AUTH, 'GET', '')).json()) as { data: RuntimesStatus }
    expect(JSON.stringify(ea.data)).not.toContain(KEY)
  })

  it('goes with its connection when the user removes it', async () => {
    expect((await send(EA_AUTH, 'DELETE', '/endpoints/onprem')).status).toBe(403)
    expect((await send(USER_AUTH, 'DELETE', '/endpoints/onprem')).status).toBe(200)
    expect(await connectionRows.byName('endpoint_onprem')).toBeUndefined()
    await expect(pickedRuntime({ model: 'custom:onprem' })).rejects.toThrow(/No runtime offers custom:onprem/)
  })
})
