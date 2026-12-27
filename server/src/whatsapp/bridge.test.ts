import { once } from 'node:events'
import fs from 'node:fs'
import http from 'node:http'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as host from '../mcp-borrowed.js'
import { fingerprint } from '../mcp-host.js'
import { Proc } from '../proc.js'
import { mcpHostServers } from '../store/mcp-host.js'
import { EA_AUTH } from '../test-auth.js'
import { api } from '../threads/test-slack-kit.js'
import { installedClient, localConnection, localToken, ownsPeer, privateGroup } from './local-install.js'

const token = 'only-a-local-test-secret'
const code = 'https://wa.me/settings/linked_devices#2@ref,noise,identity,secret,1'
const name = 'whatsapp'
const check = '/whatsapp/whatsapp/connection'
const retry = '/whatsapp/whatsapp/reconnect'
function setup() {
  const entry = {
    name,
    command: 'whatsapp-mcp',
    args: [],
    env: { WHATSAPP_API_URL: 'http://localhost:9001/api', WHATSAPP_BRIDGE_TOKEN: token },
    cwd: null,
  }
  vi.spyOn(host, 'readHostConfig').mockReturnValue({ mcpServers: { whatsapp: entry } })
  const request = vi.fn<typeof fetch>()
  vi.stubGlobal('fetch', request)
  return { entry, request, pin: async () => mcpHostServers.set(name, fingerprint(entry)) }
}
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('bridge connection controls', () => {
  it('requires an operator and a current host grant for a WhatsApp program', async () => {
    const { entry, request, pin } = setup()
    expect((await api('POST', check)).status).toBe(403)
    await pin()
    expect((await api('POST', retry, {}, EA_AUTH)).status).toBe(403)
    entry.command = 'my-whatsapp'
    expect((await api('POST', check)).status).toBe(403)
    entry.command = 'other'
    await pin()
    expect((await api('POST', retry)).status).toBe(403)
    expect(request).not.toHaveBeenCalled()
  })
  it('rejects default ports, external hosts, missing tokens and non-API paths', async () => {
    const { entry, request, pin } = setup()
    await pin()
    for (const url of [
      '',
      'http://localhost/api',
      'http://example.org:9001/api',
      'http://127.0.0.1:9001/other',
      'http://localhost:9001/api?target=x',
    ]) {
      entry.env.WHATSAPP_API_URL = url
      const response = await api('POST', check)
      expect(response.status).toBe(409)
      const error = await response.text()
      expect(error).toContain('WHATSAPP_API_URL')
      expect(error).not.toContain(token)
    }
    entry.env.WHATSAPP_API_URL = 'http://127.0.0.1:9001/api'
    for (const invalid of ['', 'short', 'x'.repeat(1025), `Bearer ${token}`]) {
      entry.env.WHATSAPP_BRIDGE_TOKEN = invalid
      const response = await api('POST', retry)
      expect(response.status).toBe(409)
      const error = await response.text()
      expect(error).toContain('WHATSAPP_BRIDGE_TOKEN')
      expect(error).not.toContain(token)
    }
    expect(request).not.toHaveBeenCalled()
  })
  it('reports health without exposing pairing secrets or asking the bridge to reconnect', async () => {
    const { request, pin } = setup()
    const healthPath = '/whatsapp/whatsapp/health'
    await pin()
    expect((await api('GET', healthPath, undefined, EA_AUTH)).status).toBe(403)
    expect(request).not.toHaveBeenCalled()
    request.mockResolvedValueOnce(
      Response.json({
        state: 'pairing',
        connected: false,
        paired: false,
        qrCode: code,
        qrExpiresAt: new Date(Date.now() + 30000).toISOString(),
        message: token,
      }),
    )
    const response = await api('GET', healthPath)
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toContain('no-store')
    const result = (await response.json()) as { data: { checked_at: string } }
    expect(Date.parse(result.data.checked_at)).toBeGreaterThan(0)
    expect(result).toEqual({
      meta: {},
      data: { connected: false, paired: false, outdated: false, checked_at: result.data.checked_at },
    })
    expect(request).toHaveBeenCalledWith(
      'http://127.0.0.1:9001/api/connection',
      expect.objectContaining({ method: 'GET' }),
    )
  })
  it('distinguishes rejected credentials without echoing the bridge response', async () => {
    const { request, pin } = setup()
    await pin()
    request.mockResolvedValueOnce(new Response(token, { status: 401 }))
    const response = await api('POST', check)
    expect(response.status).toBe(502)
    const error = await response.text()
    expect(error).toContain('rejected authentication')
    expect(error).not.toContain(token)
  })
  it('returns a fresh linking code only while pairing and never returns bridge diagnostics', async () => {
    const { request, pin } = setup()
    await pin()
    const status = {
      state: 'pairing',
      connected: false,
      paired: false,
      message: token,
      qrCode: code,
      qrExpiresAt: new Date(Date.now() + 30000).toISOString(),
    }
    request.mockResolvedValueOnce(Response.json(status))
    const res = await api('POST', retry)
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toContain('no-store')
    expect(request).toHaveBeenCalledWith(
      'http://127.0.0.1:9001/api/connection/reconnect',
      expect.objectContaining({ method: 'POST', redirect: 'error', headers: { Authorization: `Bearer ${token}` } }),
    )
    const text = await res.text()
    expect(text).toContain(code)
    expect(text).not.toContain(token)
    for (const change of [
      { connected: true },
      { paired: true },
      { qrExpiresAt: new Date(0).toISOString() },
      { qrCode: 'https://example.org/' },
    ]) {
      request.mockResolvedValueOnce(Response.json({ ...status, ...change }))
      const response = await api('POST', check)
      expect(response.status).toBe(200)
      expect(await response.text()).toContain('"pairing":null')
    }
  })
  it('checks authorization again before releasing a code', async () => {
    const { request, pin } = setup()
    await pin()
    request.mockImplementationOnce(async () => {
      await mcpHostServers.remove(name)
      return Response.json({ state: 'connected', connected: true, paired: true })
    })
    expect((await api('POST', check)).status).toBe(403)
  })
})

function layout() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'bridge-test-'))
  const command = path.join(home, '.local/bin/uv')
  const root = path.join(home, 'whatsapp-mcp')
  const server = path.join(root, 'whatsapp-mcp-server')
  const dir = path.join(root, 'whatsapp-bridge')
  const file = path.join(dir, 'store/.bridge-token')
  for (const target of [command, path.join(server, 'main.py'), path.join(dir, 'whatsapp-bridge'), file]) {
    fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 })
    fs.writeFileSync(target, target === file ? `${token}\n` : '', { mode: 0o600 })
  }
  const args = ['--directory', server, 'run', 'main.py']
  const entry = { name, command, args, env: {}, cwd: null }
  const cleanup = () => {
    fs.rmSync(home, { recursive: true, force: true })
  }
  return { home, entry, dir, file, cleanup }
}

describe('original local WhatsApp installation', () => {
  it('only accepts the exact launcher without overrides', async ({ onTestFinished }) => {
    const { entry, home, cleanup } = layout()
    onTestFinished(cleanup)
    expect(await installedClient(home)).toEqual({ command: entry.command, args: entry.args })
    expect((await api('GET', '/whatsapp/installed-client', undefined, EA_AUTH)).status).toBe(403)
    expect(await localToken(entry, home)).toBe(token)
    expect(await localToken({ ...entry, command: 'uv' }, home)).toBeNull()
    expect(await localToken({ ...entry, cwd: home }, home)).toBeNull()
    expect(await localToken({ ...entry, env: { WHATSAPP_API_URL: 'http://127.0.0.1:8081/api' } }, home)).toBeNull()
    expect(await localToken({ ...entry, args: [...entry.args, '--flag'] }, home)).toBeNull()
    expect(
      await localToken({ ...entry, args: ['--directory', path.join(home, 'other'), 'run', 'main.py'] }, home),
    ).toBeNull()
  })
  it('checks both primary and supplementary users for a private group', () => {
    const users = 'owner:x:1001:1002::/home/owner:/bin/sh'
    const groups = 'owner:x:1002:'
    expect(privateGroup(users, groups, 1001, 1002)).toBe(true)
    expect(privateGroup(users, `${groups}owner`, 1001, 1002)).toBe(true)
    expect(privateGroup(users, `${groups}other`, 1001, 1002)).toBe(false)
    expect(privateGroup(users, `${groups}\nother:x:1002:guest`, 1001, 1002)).toBe(false)
    expect(privateGroup(`${users}\nother:x:1003:1002::/:/bin/sh`, groups, 1001, 1002)).toBe(false)
    expect(privateGroup(users, 'shared:x:1002:', 1001, 1002)).toBe(false)
    expect(() => privateGroup(users, '', 1001, 1002)).toThrow('private bridge token')
  })
  it('permits a group-writable bridge only after verifying the private group', async ({ onTestFinished }) => {
    const { entry, home, dir, cleanup } = layout()
    onTestFinished(cleanup)
    const uid = String(process.getuid?.())
    const gid = String(process.getgid?.())
    const users = `owner:x:${uid}:${gid}::/:/bin/sh`
    const group = `owner:x:${gid}:`
    const lookup = async (database: string) => Promise.resolve(database === 'passwd' ? users : group)
    fs.chmodSync(dir, 0o770)
    expect(await localToken(entry, home, lookup)).toBe(token)
    await expect(
      localToken(entry, home, async (db) => Promise.resolve(db === 'passwd' ? users : `${group}guest`)),
    ).rejects.toThrow('private bridge token')
    await expect(localToken(entry, home, vi.fn().mockRejectedValue(new Error('unavailable')))).rejects.toThrow(
      'private bridge token',
    )
    fs.chmodSync(path.join(dir, 'store'), 0o770)
    await expect(localToken(entry, home, lookup)).rejects.toThrow('private bridge token')
  })
  it('refuses insecure modes, extra links and redirected files', async ({ onTestFinished }) => {
    const { entry, home, file, dir, cleanup } = layout()
    onTestFinished(cleanup)
    const read = async () => localToken(entry, home)
    fs.chmodSync(path.dirname(file), 0o770)
    await expect(read()).rejects.toThrow('private bridge token')
    fs.chmodSync(path.dirname(file), 0o700)
    fs.chmodSync(file, 0o640)
    await expect(read()).rejects.toThrow('private bridge token')
    fs.chmodSync(file, 0o600)
    fs.linkSync(file, `${file}.other`)
    await expect(read()).rejects.toThrow('private bridge token')
    fs.unlinkSync(file)
    fs.symlinkSync(`${file}.other`, file)
    await expect(read()).rejects.toThrow('private bridge token')
    fs.unlinkSync(file)
    fs.renameSync(`${file}.other`, file)
    fs.renameSync(dir, `${dir}.other`)
    fs.symlinkSync(`${dir}.other`, dir)
    await expect(read()).rejects.toThrow('private bridge token')
  })
  it('verifies the exact accepted socket, executable and cwd for both TCP tables', ({ onTestFinished }) => {
    const { home, dir, cleanup } = layout()
    onTestFinished(cleanup)
    const proc = new Proc(path.join(home, 'proc'))
    const pid = path.join(proc.root, '42')
    const fd = path.join(pid, 'fd/3')
    fs.mkdirSync(path.dirname(fd), { recursive: true })
    fs.mkdirSync(path.join(proc.root, 'net'))
    fs.symlinkSync(dir, path.join(pid, 'cwd'))
    fs.symlinkSync(path.join(dir, 'whatsapp-bridge'), path.join(pid, 'exe'))
    fs.symlinkSync('socket:[123]', fd)
    for (const table of ['tcp', 'tcp6']) {
      const ip = table === 'tcp' ? '0100007F' : '0000000000000000FFFF00000100007F'
      const file = path.join(proc.root, 'net', table)
      fs.writeFileSync(file, `0: ${ip}:1F90 ${ip}:C000 01 x x x ${String(process.getuid?.())} 0 123`)
      expect(ownsPeer(49152, proc, home)).toBe(true)
      expect(ownsPeer(49153, proc, home)).toBe(false)
      fs.unlinkSync(file)
    }
    fs.writeFileSync(
      path.join(proc.root, 'net/tcp'),
      `0: 0100007F:1F90 0100007F:C000 01 x x x ${String(process.getuid?.())} 0 123`,
    )
    fs.unlinkSync(fd)
    fs.symlinkSync('socket:[456]', fd)
    expect(ownsPeer(49152, proc, home)).toBe(false)
    fs.unlinkSync(fd)
    fs.symlinkSync('socket:[123]', fd)
    fs.unlinkSync(path.join(pid, 'exe'))
    fs.symlinkSync(path.join(home, 'other'), path.join(pid, 'exe'))
    expect(ownsPeer(49152, proc, home)).toBe(false)
  })
  it('uses the verified socket for authentication and reconnect', async ({ onTestFinished }) => {
    const { home, dir, cleanup } = layout()
    onTestFinished(cleanup)
    const fixture = http.createServer((req, res) => {
      const match = req.method === 'POST' && req.url === '/api/connection/reconnect'
      res.writeHead(match && req.headers.authorization === `Bearer ${token}` ? 200 : 401)
      res.end('fixture')
    })
    fixture.listen(0, '127.0.0.1')
    onTestFinished(() => {
      fixture.close()
    })
    await once(fixture, 'listening')
    const address = fixture.address()
    if (address === null || typeof address === 'string') {
      throw new Error('No test port')
    }
    const socket = net.connect(address.port, '127.0.0.1')
    vi.spyOn(os, 'homedir').mockReturnValue(home)
    const dial = vi.spyOn(net, 'createConnection').mockReturnValue(socket)
    vi.spyOn(Proc.prototype, 'read').mockImplementation((_, table) => {
      const peer = socket.localPort?.toString(16).toUpperCase()
      return table === 'tcp'
        ? `0: 0100007F:1F90 0100007F:${String(peer)} 01 x x x ${String(process.getuid?.())} 0 123`
        : null
    })
    vi.spyOn(Proc.prototype, 'pids').mockReturnValue([42])
    vi.spyOn(Proc.prototype, 'link').mockImplementation((_, part) =>
      part === 'exe' ? path.join(dir, 'whatsapp-bridge') : dir,
    )
    vi.spyOn(Proc.prototype, 'ownsSocket').mockReturnValue(true)
    const response = await localConnection(token, true)
    expect(dial).toHaveBeenCalledExactlyOnceWith({ host: '127.0.0.1', port: 8080 })
    expect(response.status).toBe(200)
    expect(await response.text()).toBe('fixture')
  })
  it('sends no request bytes to an unverified listener', async () => {
    const socket = new net.Socket()
    Object.defineProperty(socket, 'localPort', { value: 49152 })
    vi.spyOn(Proc.prototype, 'read').mockReturnValue(null)
    vi.spyOn(net, 'createConnection').mockReturnValue(socket)
    const write = vi.spyOn(socket, 'write')
    const response = localConnection(token, false)
    socket.emit('connect')
    await expect(response).rejects.toThrow('verify the local WhatsApp bridge')
    expect(write).not.toHaveBeenCalled()
    expect(socket.destroyed).toBe(true)
  })
})
