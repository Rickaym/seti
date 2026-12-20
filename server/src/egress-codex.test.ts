import http from 'node:http'
import https from 'node:https'
import type { AddressInfo } from 'node:net'
import { expect, it, vi } from 'vitest'
import { serveCodex } from './egress-codex.js'

it('only authenticates model POSTs and streams the reply without account headers', async () => {
  const mint = vi.fn(async () => Promise.resolve({ token: 'test-access', accountId: 'test-workspace' }))
  const proxy = http.createServer((req, res) => {
    void serveCodex(req, res, mint)
  })
  await new Promise<void>((resolve) => proxy.listen(0, '127.0.0.1', resolve))
  const url = `http://127.0.0.1:${String((proxy.address() as AddressInfo).port)}`
  let received: http.IncomingHttpHeaders = {}
  const upstream = http.createServer((req, res) => {
    received = req.headers
    req.resume()
    res.writeHead(200, { 'set-cookie': 'private', 'content-type': 'text/event-stream' })
    res.end('data: done\n\n')
  })
  await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve))
  const spy = vi.spyOn(https, 'request').mockImplementation((...args: Parameters<typeof https.request>) => {
    const [target, options, callback] = args
    expect(target).toBe('https://chatgpt.com/backend-api/codex/responses')
    return http.request({ ...options, host: '127.0.0.1', port: (upstream.address() as AddressInfo).port }, callback)
  })
  try {
    expect((await fetch(`${url}/codex/responses`)).status).toBe(403)
    expect((await fetch(`${url}/codex/account`, { method: 'POST' })).status).toBe(403)
    expect(mint).not.toHaveBeenCalled()
    const response = await fetch(`${url}/codex/responses`, {
      method: 'POST',
      headers: { authorization: 'Bearer placeholder', 'chatgpt-account-id': 'foreign', cookie: 'private' },
      body: '{}',
    })
    expect(await response.text()).toContain('data: done')
    expect(received.authorization).toBe('Bearer test-access')
    expect(received['chatgpt-account-id']).toBe('test-workspace')
    expect(received.cookie).toBeUndefined()
    expect(response.headers.has('set-cookie')).toBe(false)
  } finally {
    spy.mockRestore()
    proxy.close()
    upstream.close()
  }
})
