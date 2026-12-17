import { randomUUID } from 'node:crypto'
import {
  networkAddress,
  networkHostBody,
  parsePorts,
  rulesRefusal,
  type NetworkHostsStatus,
  type SetiControlLevel,
  type Task,
} from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { asAgent, asMod } from './access.js'
import { effectiveAccess, setTaskAccess } from './agent-access.js'
import { capOf, capStart } from './agent-cap.js'
import { createApp } from './app.js'
import { sql, tasks } from './db.js'
import { createNetworkHost } from './network-hosts.js'
import { setiToolNamed } from './seti-tools/catalog.js'
import { callSetiTool } from './seti-tools/server.js'
import { auditEvents } from './store/audit.js'
import { userApi } from './test-api.js'
import { EA_AUTH } from './test-auth.js'

const app = createApp()
const { sendRaw } = userApi(app)
const BASE = '/access/network-hosts'

async function data<T>(res: Response): Promise<T> {
  expect(res.status, await res.clone().text()).toBe(200)
  return ((await res.json()) as { data: T }).data
}

const postgres = (alias: string, address = `${alias}.example.com`) => ({
  alias,
  address,
  kind: 'postgres',
  rules: [{ protocol: 'tcp', from: 5432, to: 5432 }],
})

async function newTask(level: SetiControlLevel = 'self'): Promise<Task> {
  const id = randomUUID()
  const title = `Agent ${id.slice(0, 8)}`
  await tasks.insert({ id, title, repo_id: null, cwd: '/tmp', worktree: false, pr_urls: [], seti_control: level })
  await tasks.setSandbox(id, true)
  const task = await tasks.get(id)
  if (task === undefined) {
    throw new Error('task was not stored')
  }
  return task
}

const accessRows = async (alias: string) =>
  (
    await sql<{ n: number }[]>`SELECT (SELECT count(*) FROM task_access WHERE kind = 'nethost' AND item = ${alias})
      + (SELECT count(*) FROM access_default WHERE kind = 'nethost' AND item = ${alias})
      + (SELECT count(*) FROM credential_access WHERE kind = 'nethost' AND item = ${alias}) AS n`
  )[0]?.n

describe('network host addresses and ports', () => {
  it('takes one exact name, an address or a block of at most 256 addresses', () => {
    expect(networkAddress(' DB.Example.com. ')).toEqual({ kind: 'name', address: 'db.example.com' })
    expect(networkAddress('203.0.113.7')).toEqual({ kind: 'ip', address: '203.0.113.7' })
    expect(networkAddress('2001:db8::7')).toEqual({ kind: 'ip', address: '2001:db8::7' })
    expect(networkAddress('203.0.113.0/24')).toEqual({ kind: 'cidr', address: '203.0.113.0/24' })
    expect(networkAddress('2001:db8::/120').kind).toBe('cidr')
    for (const refused of [
      '198.51.100.0/23',
      '2001:db8::/119',
      '*.example.com',
      '999.1.1.1',
      'a b',
      '198.51.100.1/33',
    ]) {
      expect(networkAddress(refused).kind, refused).toBeNull()
    }
  })

  /* eslint-disable sonarjs/no-hardcoded-ip -- the spellings of one address the store must fold into one */
  it('stores each address in one form, so two spellings of it are the same', () => {
    const stored = (text: string) => {
      const read = networkAddress(text)
      return read.kind === null ? read.refusal : read.address
    }
    for (const loopback of ['::1', '0:0:0:0:0:0:0:1', '0::1', '::0001']) {
      expect(stored(loopback), loopback).toBe('::1')
    }
    expect(stored('2001:0DB8:0:0:1:0:0:1')).toBe('2001:db8::1:0:0:1')
    expect(stored('2001:db8:0:0:0:0:2:1')).toBe('2001:db8::2:1')
    expect(stored('2001:db8:1:2:3:4:5:6')).toBe('2001:db8:1:2:3:4:5:6')
    expect(stored('::ffff:127.0.0.1')).toBe('127.0.0.1')
    expect(stored('::FFFF:7f00:1')).toBe('127.0.0.1')
    expect(stored('64:ff9b::7f00:1')).toBe('64:ff9b::7f00:1')
    expect(stored('::')).toBe('::')
    expect(stored('::127.0.0.1')).toBe('Give the IPv4 address itself, not an IPv4-compatible IPv6 address')
    expect(stored('2001:DB8:0::/120')).toBe('2001:db8::/120')
  })

  it('refuses a block that does not start at its network address, naming the block', () => {
    expect(networkAddress('203.0.113.3/28')).toEqual({
      kind: null,
      refusal: '203.0.113.3/28 is not the start of its block; give 203.0.113.0/28',
    })
    expect(networkAddress('2001:db8::5/120')).toEqual({
      kind: null,
      refusal: '2001:db8::5/120 is not the start of its block; give 2001:db8::/120',
    })
    expect(networkAddress('::ffff:203.0.113.0/120').kind).toBeNull()
  })
  /* eslint-enable sonarjs/no-hardcoded-ip -- only the spelling cases need it */

  it('refuses a name a resolver would read as an address', () => {
    for (const numeric of ['0x7f000001', '0x7f.1', '0x7f.0.0.1', '1.2.3', 'host.0x10', 'db.123']) {
      expect(networkAddress(numeric), numeric).toEqual({
        kind: null,
        refusal: 'A name that ends in a number reads as an address; give the address itself',
      })
    }
    expect(networkAddress('db.example.com.0a').kind).toBe('name')
  })

  it('reads ports and ranges and refuses SSH, overlaps and more ports than a protocol allows', () => {
    expect(parsePorts('5432, 10000-20000', 'udp')).toEqual({
      rules: [
        { protocol: 'udp', from: 5432, to: 5432 },
        { protocol: 'udp', from: 10_000, to: 20_000 },
      ],
    })
    expect(parsePorts('70000', 'tcp')).toHaveProperty('error')
    const tcp = (from: number, to = from) => ({ protocol: 'tcp' as const, from, to })
    expect(rulesRefusal([])).toBe('Give at least one TCP or UDP port')
    expect(rulesRefusal([tcp(20, 25)])).toContain('Settings, SSH')
    expect(rulesRefusal([tcp(5432), tcp(5400, 5500)])).toBe('The ports of one protocol overlap')
    expect(rulesRefusal([tcp(8000, 8064)])).toBe('A host opens at most 64 TCP ports')
    expect(rulesRefusal([{ protocol: 'udp', from: 10_000, to: 20_000 }])).toBeNull()
  })

  it('keeps Private network for a name only', () => {
    const body = { kind: 'custom', rules: [{ protocol: 'tcp', from: 9000, to: 9000 }], private: true }
    expect(networkHostBody.parse({ ...body, address: '203.0.113.7' }).private).toBe(false)
    expect(networkHostBody.parse({ ...body, address: 'pbx.lan.example' }).private).toBe(true)
  })
})

describe('network hosts', () => {
  it('adds a host off for every agent, audits each change and refuses a second of the same name', async () => {
    const added = await data<NetworkHostsStatus>(await sendRaw('POST', BASE, postgres('staging-db')))
    expect(added.hosts.find((host) => host.alias === 'staging-db')).toMatchObject({
      address: 'staging-db.example.com',
      address_kind: 'name',
      default_enabled: false,
      sets: [],
    })
    expect(await auditEvents.latest('system.network_host_created')).toMatchObject({
      summary: 'Added the network host staging-db (Postgres): staging-db.example.com, TCP 5432, off for every agent',
    })
    expect((await sendRaw('POST', BASE, postgres('Staging-DB'))).status).toBe(409)
    const changed = { ...postgres('staging-db'), alias: undefined, rules: [{ protocol: 'tcp', from: 6543, to: 6543 }] }
    await data(await sendRaw('PUT', `${BASE}/staging-db`, changed))
    expect(await auditEvents.latest('system.network_host_changed')).toMatchObject({
      summary: 'Changed the network host staging-db: ports: TCP 5432 -> TCP 6543',
    })
    expect((await sendRaw('PUT', `${BASE}/nowhere`, changed)).status).toBe(404)
  })

  it('keeps one host per address, whatever its spelling', async () => {
    // eslint-disable-next-line sonarjs/no-hardcoded-ip -- a mapped spelling the store turns into IPv4
    await data(await sendRaw('POST', BASE, postgres('mapped', '::ffff:203.0.113.9')))
    const listed = await data<NetworkHostsStatus>(await sendRaw('GET', BASE))
    expect(listed.hosts.find((host) => host.alias === 'mapped')?.address).toBe('203.0.113.9')
    const again = await sendRaw('POST', BASE, postgres('again', '203.0.113.9'))
    expect(again.status).toBe(409)
    expect(await again.text()).toContain('mapped already names 203.0.113.9')
  })

  it('refuses an address or ports Seti does not take, naming why', async () => {
    const wide = await sendRaw('POST', BASE, postgres('wide', '198.51.100.0/16'))
    expect(wide.status).toBe(400)
    expect(await wide.text()).toContain('at most 256 addresses')
    const ssh = await sendRaw('POST', BASE, { ...postgres('ssh'), rules: [{ protocol: 'tcp', from: 22, to: 22 }] })
    expect(ssh.status).toBe(400)
    expect(await ssh.text()).toContain('Settings, SSH')
  })

  it('turns on by default, in a credential or for one agent, and deletes with every choice', async () => {
    await data(await sendRaw('POST', BASE, postgres('qa-db')))
    const task = await newTask()
    const item = async () =>
      (await effectiveAccess(task)).items.find((entry) => entry.kind === 'nethost' && entry.id === 'qa-db')
    expect(await item()).toMatchObject({ id: 'qa-db', enabled: false, detail: 'qa-db.example.com, TCP 5432' })

    await data(
      await sendRaw('PUT', '/credentials/profiles/default/access', { kind: 'nethost', id: 'qa-db', enabled: true }),
    )
    expect(await item()).toMatchObject({ enabled: true, credential: true })
    const listed = await data<NetworkHostsStatus>(await sendRaw('GET', BASE))
    expect(listed.hosts.find((host) => host.alias === 'qa-db')?.sets).toEqual([{ id: 'default', name: 'Default' }])

    await setTaskAccess(task, { kind: 'nethost', id: 'qa-db', enabled: false })
    expect(await item()).toMatchObject({ enabled: false, override: false })
    await data(await sendRaw('PUT', '/access/defaults', { kind: 'nethost', id: 'qa-db', enabled: true }))
    expect(await auditEvents.latest('system.access_default_changed')).toMatchObject({
      summary: 'Turned network host qa-db on by default for agents without their own choice',
    })
    expect(await accessRows('qa-db')).toBe(3)

    await data(await sendRaw('DELETE', `${BASE}/qa-db`))
    expect(await accessRows('qa-db')).toBe(0)
    expect(await auditEvents.latest('system.network_host_deleted')).toMatchObject({
      detail: { alias: 'qa-db', removed_from_sets: ['Default'] },
    })
  })

  it('lets the EA read hosts but change none of them, and refuses agents and mods', async () => {
    await data(await sendRaw('POST', BASE, postgres('ea-db')))
    expect((await sendRaw('GET', BASE, undefined, EA_AUTH)).status).toBe(200)
    const refusals = [
      await sendRaw('POST', BASE, postgres('ea-new'), EA_AUTH),
      await sendRaw('PUT', `${BASE}/ea-db`, { ...postgres('ea-db'), alias: undefined }, EA_AUTH),
      await sendRaw('DELETE', `${BASE}/ea-db`, undefined, EA_AUTH),
      await sendRaw('PUT', '/access/defaults', { kind: 'nethost', id: 'ea-db', enabled: true }, EA_AUTH),
      await sendRaw(
        'PUT',
        '/credentials/profiles/default/access',
        { kind: 'nethost', id: 'ea-db', enabled: true },
        EA_AUTH,
      ),
    ]
    expect(refusals.map((res) => res.status)).toEqual([403, 403, 403, 403, 403])
    const host = { address: 'x.example.com', kind: 'custom', rules: [{ protocol: 'tcp', from: 9000, to: 9000 }] }
    const values = networkHostBody.parse(host)
    await expect(
      asAgent({ id: 't1', title: 'Agent', seti_control: 'full' }, async () => createNetworkHost('agent-db', values)),
    ).rejects.toMatchObject({ status: 403 })
    await expect(
      asMod({ id: 'sample', grants: [] }, async () => createNetworkHost('mod-db', values)),
    ).rejects.toMatchObject({ status: 403 })
  })

  it("shows an agent only its own hosts' addresses, and others by alias", async () => {
    await data(await sendRaw('POST', BASE, postgres('own-db', 'own.example.com')))
    await data(await sendRaw('POST', BASE, postgres('other-db', 'other.example.com')))
    const self = await newTask()
    await setTaskAccess(self, { kind: 'nethost', id: 'own-db', enabled: true })
    const reach = (await callSetiTool(setiToolNamed('agent_access'), self.id, {})).content[0]?.text ?? ''
    expect(reach).toContain('own.example.com, TCP 5432')
    expect(reach).toContain('other-db')
    expect(reach).not.toContain('other.example.com')
    const full = await newTask('full')
    await setTaskAccess(full, { kind: 'nethost', id: 'own-db', enabled: true })
    const catalog = (await callSetiTool(setiToolNamed('agent_access'), full.id, {})).content[0]?.text ?? ''
    expect(catalog).toContain('own.example.com')
    expect(catalog).not.toContain('other.example.com')
  })

  it('keeps an agent-started agent off every network host its starter lacks', async () => {
    await data(await sendRaw('POST', BASE, postgres('cap-db')))
    await data(await sendRaw('PUT', '/access/defaults', { kind: 'nethost', id: 'cap-db', enabled: true }))
    const caller = await newTask()
    expect((await capStart(await capOf(caller))).access).not.toContainEqual(
      expect.objectContaining({ kind: 'nethost', id: 'cap-db' }),
    )
    await setTaskAccess(caller, { kind: 'nethost', id: 'cap-db', enabled: false })
    const capped = await capStart(await capOf(caller))
    expect(capped.access).toContainEqual({ kind: 'nethost', id: 'cap-db', enabled: false })
    expect(capped.held).toContain(`Network host cap-db: beyond what ${caller.title} has`)
  })
})
