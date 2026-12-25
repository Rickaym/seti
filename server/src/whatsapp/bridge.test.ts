import { afterEach, describe, expect, it, vi } from 'vitest'
import * as host from '../mcp-borrowed.js'
import { fingerprint } from '../mcp-host.js'
import { mcpHostServers } from '../store/mcp-host.js'
import { EA_AUTH } from '../test-auth.js'
import { api } from '../threads/test-slack-kit.js'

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
