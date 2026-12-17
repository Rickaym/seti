import fs from 'node:fs'
import http from 'node:http'
import net, { type AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { MACHINE_REFUSAL, type MachineClass } from '@seti/shared'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { directAddress, type EgressCredentials } from './egress-hosts.js'
import { startEgressProxy, type EgressOptions, type EgressProxy, type Upstream } from './egress-proxy.js'
import { checkedAddress, entryMachineRefusal, localClass, MachineRefused, ownAddresses } from './machine-addresses.js'
import { loadSandboxCa, type SandboxCa } from './sandbox-ca.js'

/* eslint-disable sonarjs/no-hardcoded-ip -- the addresses the hard refuse list is tested with */

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'seti-egress-machine-'))
let ca: SandboxCa
let victim: http.Server
let victimPort = 0
let victimHits = 0
let redirector: http.Server
let redirectorPort = 0
let proxies = 0

const none = async () => Promise.resolve(null)
const credentials: EgressCredentials = { claude: none, github: none, connector: none }
const answers =
  (...addresses: string[]) =>
  async () =>
    Promise.resolve(addresses.map((address) => ({ address })))

/** A non-loopback address of this machine's own interfaces, where it has one. */
const ownAddress = ownAddresses().find((address) => net.isIPv4(address) && !address.startsWith('127.'))

async function listen(server: net.Server): Promise<number> {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return (server.address() as AddressInfo).port
}

beforeAll(async () => {
  ca = await loadSandboxCa(path.join(dir, 'ca'))
  victim = http.createServer((_req, res) => {
    victimHits += 1
    res.end('a service on this machine')
  })
  victimPort = await listen(victim)
  redirector = http.createServer((_req, res) => {
    res.writeHead(302, { location: `http://localhost:${String(victimPort)}/admin` })
    res.end()
  })
  redirectorPort = await listen(redirector)
})

afterAll(() => {
  victim.close()
  redirector.close()
  fs.rmSync(dir, { recursive: true, force: true })
})

describe('checkedAddress', () => {
  it('refuses localhost names before any lookup', async () => {
    const lookup = async () => Promise.reject(new Error('looked up'))
    for (const host of ['localhost', 'LOCALHOST.', 'seti.localhost', 'a.b.localhost']) {
      await expect(checkedAddress(host, lookup), host).rejects.toBeInstanceOf(MachineRefused)
    }
  })

  it('refuses every spelling of a loopback, metadata or platform address named outright', async () => {
    const literals = [
      '127.0.0.1',
      '127.1',
      '0x7f.1',
      '0177.0.0.1',
      '2130706433',
      '0',
      '0.0.0.0',
      '::1',
      '[::1]',
      '::',
      '::ffff:127.0.0.1',
      '::ffff:7f00:1',
      '64:ff9b::127.0.0.1',
      '64:ff9b::a9fe:a9fe',
      '169.254.169.254',
      '169.254.170.2',
      'fe80::1%eth0',
      'fd00:ec2::254',
      'fd20:ce::254',
      '100.100.100.200',
      '192.0.0.192',
      '168.63.129.16',
      '224.0.0.251',
      'ff02::1',
      '255.255.255.255',
      '240.0.0.1',
    ]
    for (const host of literals) {
      await expect(checkedAddress(host, answers('8.8.8.8')), host).rejects.toThrow(MACHINE_REFUSAL)
    }
  })

  it.skipIf(ownAddress === undefined)("refuses this machine's own interface addresses, named or resolved", async () => {
    const address = ownAddress ?? ''
    await expect(checkedAddress(address)).rejects.toMatchObject({ class: 'this_machine' })
    await expect(checkedAddress(`::ffff:${address}`)).rejects.toMatchObject({ class: 'this_machine' })
    await expect(checkedAddress('me.example', answers(address))).rejects.toMatchObject({ class: 'this_machine' })
  })

  it('refuses a name when any address of its answer is on the list, and pins the one it checked', async () => {
    await expect(checkedAddress('mixed.example', answers('203.0.113.10', '127.0.0.1'))).rejects.toThrow(MACHINE_REFUSAL)
    const turns = ['203.0.113.10', '127.0.0.1']
    const rebinding = async () => Promise.resolve([{ address: turns.shift() ?? '' }])
    expect(await checkedAddress('rebind.example', rebinding)).toBe('203.0.113.10')
    await expect(checkedAddress('rebind.example', rebinding)).rejects.toMatchObject({ class: 'loopback' })
  })

  it('reaches public addresses and private networks, named or resolved, as the allowlist says', async () => {
    for (const address of ['10.1.2.3', '172.16.0.9', '192.168.1.20', 'fd12:3456::1', '::ffff:10.0.0.1']) {
      expect(await checkedAddress('git.corp.example', answers(address))).toBe(address)
    }
    expect(await checkedAddress('10.1.2.3')).toBe('10.1.2.3')
    expect(await directAddress('github.com', 443, answers('140.82.112.3'))).toEqual({ host: '140.82.112.3', port: 443 })
  })
})

describe('local bridges', () => {
  const nic = (address: string, cidr: string) =>
    ({ address, cidr, netmask: '255.255.0.0', family: 'IPv4', mac: '', internal: false }) as const

  it("refuses every container on this machine's own bridges, in any form, and nothing beyond them", async () => {
    const spy = vi.spyOn(os, 'networkInterfaces').mockReturnValue({
      eth0: [nic('10.240.0.6', '10.240.0.6/16')],
      docker0: [nic('172.17.0.1', '172.17.0.1/16')],
      'br-5f2c1a': [nic('172.18.0.1', '172.18.0.1/16')],
    })
    try {
      for (const address of ['172.17.0.5', '::ffff:172.17.0.5', '64:ff9b::ac12:9', '172.18.200.3']) {
        expect(localClass(address), address).toBe('this_machine')
      }
      await expect(checkedAddress('db.example', answers('172.18.0.4'))).rejects.toMatchObject({
        class: 'this_machine',
      })
      expect(localClass('10.240.0.7')).toBeNull()
      expect(localClass('172.19.0.5')).toBeNull()
    } finally {
      spy.mockRestore()
    }
  })
})

describe('entryMachineRefusal', () => {
  it('refuses entries that name this machine, and names that resolve to it when added', async () => {
    for (const entry of ['localhost:3006', '127.0.0.1', '2130706433:80', '169.254.169.254', 'dev.localhost:5173']) {
      expect(await entryMachineRefusal(entry, answers('8.8.8.8')), entry).toBe(MACHINE_REFUSAL)
    }
    expect(await entryMachineRefusal('db.example.com:5432', answers('127.0.0.1'))).toBe(MACHINE_REFUSAL)
  })

  it('leaves patterns, private addresses and names that do not resolve to the proxy', async () => {
    const fails = async () => Promise.reject(new Error('ENOTFOUND'))
    expect(await entryMachineRefusal('*.example.com', answers('127.0.0.1'))).toBeNull()
    expect(await entryMachineRefusal('10.0.0.5:8080', answers('127.0.0.1'))).toBeNull()
    expect(await entryMachineRefusal('nowhere.example', fails)).toBeNull()
    expect(await entryMachineRefusal('api.example.com', answers('93.184.215.14'))).toBeNull()
  })
})

describe('the proxy and the hard refuse list', () => {
  async function proxy(allowed: readonly string[], extra: Partial<EgressOptions> = {}) {
    const refusals: [string, number, MachineClass][] = []
    const running = await startEgressProxy({
      socketPath: path.join(dir, `proxy-${String(++proxies)}.sock`),
      allowed: async () => Promise.resolve(allowed),
      ca,
      credentials,
      onMachineRefused: (host, port, refused) => refusals.push([host, port, refused]),
      ...extra,
    })
    return { running, refusals }
  }

  const plain = async (running: EgressProxy, url: string) =>
    new Promise<{ status: number; body: string; location: string | undefined }>((resolve, reject) => {
      const req = http.request({ socketPath: running.socketPath, path: url, method: 'GET' }, (res) => {
        let body = ''
        res.on('data', (chunk: Buffer) => (body += chunk.toString()))
        res.on('end', () => {
          resolve({ status: res.statusCode ?? 0, body, location: res.headers.location })
        })
      })
      req.on('error', reject)
      req.end()
    })

  const connectStatus = async (running: EgressProxy, authority: string) =>
    new Promise<number>((resolve, reject) => {
      const req = http.request({ socketPath: running.socketPath, method: 'CONNECT', path: authority })
      req.on('connect', (res, socket) => {
        socket.destroy()
        resolve(res.statusCode ?? 0)
      })
      req.on('error', reject)
      req.end()
    })

  it('refuses allowlisted loopback hosts in every spelling, over plain HTTP and CONNECT', async () => {
    const port = String(victimPort)
    const { running, refusals } = await proxy([`localhost:${port}`, `127.0.0.1:${port}`])
    try {
      for (const host of ['127.0.0.1', 'localhost', '2130706433', '127.0.0.1.', '0x7f.0.0.1']) {
        const answer = await plain(running, `http://${host}:${port}/`)
        expect(answer.status, host).toBe(403)
        expect(answer.body).toContain(MACHINE_REFUSAL)
      }
      for (const host of ['127.0.0.1', 'localhost', 'LOCALHOST.', '0x7f.1', '2130706433']) {
        expect(await connectStatus(running, `${host}:${port}`), host).toBe(403)
      }
      expect(victimHits).toBe(0)
      expect(refusals[0]).toEqual(['127.0.0.1', victimPort, 'loopback'])
    } finally {
      await running.close()
    }
  })

  it('refuses this machine on routes other than the allowlist, such as an ssh first hop', async () => {
    const authority = `127.0.0.1:${String(victimPort)}`
    const { running } = await proxy([], { ssh: async (target) => Promise.resolve(target === authority) })
    try {
      expect(await connectStatus(running, authority)).toBe(403)
      expect(victimHits).toBe(0)
    } finally {
      await running.close()
    }
  })

  it('relays a redirect unchanged and refuses the request that follows it to this machine', async () => {
    const upstream: Upstream = {
      address: async (host, port) =>
        host === 'redirector.test' ? { host: '127.0.0.1', port: redirectorPort } : directAddress(host, port),
    }
    const { running } = await proxy(['redirector.test:80', `localhost:${String(victimPort)}`], { upstream })
    try {
      const first = await plain(running, 'http://redirector.test/')
      expect(first.status).toBe(302)
      expect(first.location).toBe(`http://localhost:${String(victimPort)}/admin`)
      const followed = await plain(running, first.location ?? '')
      expect(followed.status).toBe(403)
      expect(victimHits).toBe(0)
    } finally {
      await running.close()
    }
  })
})
/* eslint-enable sonarjs/no-hardcoded-ip -- only the tests above need it */
