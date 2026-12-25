import os from 'node:os'
import path from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import * as access from './aws-access.js'
import * as decisions from './codex-decide.js'
import { tasks, sql } from './db.js'
import * as grants from './gmail/grant.js'
import * as gmail from './gmail/native.js'
import * as checks from './gmail/readiness.js'
import * as tickets from './gmail/tickets.js'
import { callHostServer, closeHostServers, openHostServers } from './host-relay.js'
import { integrationRegistry, runtimePins } from './integration-registry.js'
import { integrationStatus } from './integration-status.js'
import * as host from './mcp-borrowed.js'
import * as processHost from './mcp-host-process.js'
import { fingerprint } from './mcp-host.js'
import { relayedNames } from './native-runtime.js'
import { mcpHostServers } from './store/mcp-host.js'
import { taskMcpChoices } from './store/mcp.js'
import { EA_AUTH } from './test-auth.js'
import { api, quietTask } from './threads/test-slack-kit.js'
import * as bridge from './whatsapp/bridge.js'
import * as wa from './whatsapp/native.js'

const name = 'direct-mail'
const url = `/mcp/integration-runtime/${name}`
const entry = { type: 'http', url: 'https://gmailmcp.googleapis.com/mcp/v1' }
afterEach(async () => {
  vi.restoreAllMocks()
  await sql`DELETE FROM integration_runtime`
})

async function setup() {
  vi.spyOn(host, 'readHostConfig').mockReturnValue({ mcpServers: { [name]: entry } })
  vi.spyOn(grants, 'gmailLogin').mockReturnValue({
    name,
    key: 'key',
    url: new URL(entry.url),
    clientId: '123456789-test.apps.googleusercontent.com',
    clientSecret: undefined,
    accessToken: undefined,
    refreshToken: undefined,
    expiresAt: undefined,
    authorizationServer: undefined,
    metadataUrl: undefined,
  })
  const driver = (await integrationRegistry()).drivers.find((d) => d.name === name)
  expect(driver?.native).toBe(false)
  return { revision: driver?.revision, native: true }
}

it('requires a current account, user action and working direct API access before switching', async () => {
  const input = await setup()
  const probe = vi.spyOn(checks, 'checkMailThreading').mockResolvedValue({ state: 'not_ready', detail: null })
  expect((await api('PUT', url, input, EA_AUTH)).status).toBe(403)
  expect((await api('PUT', url, { ...input, revision: '0'.repeat(64) })).status).toBe(409)
  expect(probe).not.toHaveBeenCalled()
  expect((await api('PUT', url, input)).status).toBe(409)
  expect(await runtimePins()).toHaveLength(0)
})

it('lets the user clear a stale selection without activating a changed account', async () => {
  const input = await setup()
  await sql`INSERT INTO integration_runtime(name,revision,provider) VALUES (${name},${'0'.repeat(64)},'gmail')`
  const driver = (await integrationRegistry()).drivers.find((d) => d.name === name)
  expect(driver?.native_stale).toBe(true)
  expect(driver?.native).toBeUndefined()
  expect((await api('PUT', url, input)).status).toBe(409)
  expect((await api('PUT', url, { ...input, native: false })).status).toBe(200)
  expect(await runtimePins()).toHaveLength(0)
})

it('preserves grants, decides before execution, uses edited arguments and stops stale sessions on revocation', async () => {
  const input = await setup()
  vi.spyOn(checks, 'checkMailThreading').mockResolvedValue({ state: 'ready', detail: null })
  vi.spyOn(access, 'sandboxed').mockResolvedValue(true)
  const id = await quietTask()
  const task = await tasks.get(id)
  if (!task) {
    throw new Error('task missing')
  }
  expect((await api('PUT', url, input)).status).toBe(200)
  expect(await relayedNames()).toContain(name)
  expect(await openHostServers(task, new Set())).toHaveLength(0)
  await taskMcpChoices.set(id, { [name]: true })
  const servers = await openHostServers(task, new Set())
  expect(servers.find((s) => s.name === name)?.tools.map((t) => t.name)).toContain('reply')
  const call = vi.spyOn(gmail, 'callNativeGmail').mockResolvedValue({ content: [] })
  const ticket = vi.spyOn(tickets, 'noteMailTicket').mockImplementation(() => undefined)
  const decide = vi.spyOn(decisions, 'decideRelayedCall').mockResolvedValue({ allow: false, message: 'declined' })
  const reply = async () =>
    callHostServer(id, { server: name, tool: 'reply', args: { body: 'draft' } }, new AbortController().signal)
  await reply()
  expect(ticket).not.toHaveBeenCalled()
  expect(call).not.toHaveBeenCalled()
  decide.mockResolvedValue({ allow: true, input: { body: 'edited' } })
  await reply()
  expect(ticket).toHaveBeenCalledWith(id, 'mcp__direct-mail__reply', { body: 'edited' })
  expect(call).toHaveBeenCalledWith('reply', { body: 'edited' }, name, id)
  await taskMcpChoices.set(id, { [name]: false })
  await reply()
  expect(call).toHaveBeenCalledTimes(1)
  await taskMcpChoices.set(id, { [name]: true })
  expect((await api('PUT', url, { ...input, native: false })).status).toBe(200)
  expect(await relayedNames()).not.toContain(name)
  await reply()
  expect(call).toHaveBeenCalledTimes(1)
  expect((await taskMcpChoices.get(id))[name]).toBe(true)
  closeHostServers(id)
})

it('reports the native tool list and just the public Google project hint', async () => {
  await setup()
  const status = await integrationStatus()
  const mail = status.find((row) => row.provider === 'gmail')?.drivers?.[0]
  expect(mail?.google_project).toBe('123456789')
  expect(mail?.native_tools).toContain('get_thread')
  expect(JSON.stringify(status)).not.toContain('apps.googleusercontent.com')
})

it('requires a paired WhatsApp bridge, skips Python and rejects stale host grants', async () => {
  const server = 'whatsapp'
  const launcher = {
    name: server,
    command: path.join(os.homedir(), '.local/bin/uv'),
    args: ['--directory', path.join(os.homedir(), 'whatsapp-mcp/whatsapp-mcp-server'), 'run', 'main.py'],
    cwd: null,
    env: {},
  }
  vi.spyOn(host, 'readHostConfig').mockReturnValue({ mcpServers: { whatsapp: launcher } })
  await mcpHostServers.set(server, fingerprint(launcher))
  const id = await quietTask()
  const task = await tasks.get(id)
  if (!task) {
    throw new Error('task missing')
  }
  vi.spyOn(access, 'sandboxed').mockResolvedValue(true)
  await taskMcpChoices.set(id, { whatsapp: true })
  const pin = (await integrationRegistry()).drivers.find((d) => d.name === server)
  const input = { revision: pin?.revision, native: true }
  const route = '/mcp/integration-runtime/whatsapp'
  const probe = vi
    .spyOn(bridge, 'bridgeConnection')
    .mockResolvedValue({ paired: false, connected: false, outdated: false, pairing: null })
  expect((await api('PUT', route, input)).status).toBe(409)
  probe.mockResolvedValue({ paired: true, connected: true, outdated: false, pairing: null })
  expect((await api('PUT', route, input)).status).toBe(200)
  const started = vi.spyOn(processHost, 'startHostProcess').mockRejectedValue(new Error('unexpected launch'))
  const servers = await openHostServers(task, new Set())
  expect(servers.find((s) => s.name === server)?.tools.map((t) => t.name)).toContain('send_message')
  expect(started).not.toHaveBeenCalled()
  vi.spyOn(decisions, 'decideRelayedCall').mockResolvedValue({ allow: true })
  const called = vi.spyOn(wa, 'callWhatsApp').mockResolvedValue({ content: [] })
  const read = async () => callHostServer(id, { server, tool: 'list_chats', args: {} }, new AbortController().signal)
  await read()
  expect(called).toHaveBeenCalledTimes(1)
  await mcpHostServers.remove(server)
  await read()
  expect(called).toHaveBeenCalledTimes(1)
  closeHostServers(id)
})
