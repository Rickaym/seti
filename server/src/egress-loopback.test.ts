import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { createApp } from './app.js'
import { sql, tasks } from './db.js'
import { openLoopback, proxyAuthorized } from './egress-loopback.js'
import { EA_AUTH, USER_AUTH } from './test-auth.js'

const TOKEN = 'a'.repeat(32)
const encoded = (user: string, token: string) => Buffer.from(`${user}:${token}`).toString('base64')
const basic = (user: string, token: string) => `Basic ${encoded(user, token)}`

describe('the proxy token on loopback', () => {
  it('takes only Basic credentials of the seti user with the exact token', () => {
    expect(proxyAuthorized(basic('seti', TOKEN), TOKEN)).toBe(true)
    expect(proxyAuthorized(basic('seti', 'b'.repeat(32)), TOKEN)).toBe(false)
    expect(proxyAuthorized(basic('other', TOKEN), TOKEN)).toBe(false)
    expect(proxyAuthorized(`Bearer ${TOKEN}`, TOKEN)).toBe(false)
    expect(proxyAuthorized(undefined, TOKEN)).toBe(false)
  })
})

describe('the loopback listener', () => {
  const handled: string[] = []
  const handlers = {
    request: (req: http.IncomingMessage, res: http.ServerResponse) => {
      handled.push(req.url ?? '')
      res.end('handled')
    },
    connect: () => undefined,
  }

  const get = async (port: number, target: string, auth?: string) =>
    new Promise<{ status: number; body: string }>((resolve, reject) => {
      const headers = auth === undefined ? {} : { 'proxy-authorization': auth }
      const req = http.get({ host: '127.0.0.1', port, path: target, headers }, (res) => {
        let body = ''
        res.on('data', (chunk: Buffer) => (body += chunk.toString()))
        res.on('end', () => {
          resolve({ status: res.statusCode ?? 0, body })
        })
      })
      req.on('error', reject)
    })

  it('answers 407 without the token, refuses requests to itself and serves proxy requests with it', async () => {
    const loopback = await openLoopback(TOKEN, 0, handlers)
    try {
      expect((await get(loopback.port, 'http://example.com/')).status).toBe(407)
      expect((await get(loopback.port, '/v1/messages', basic('seti', TOKEN))).status).toBe(403)
      expect(await get(loopback.port, 'http://example.com/a', basic('seti', TOKEN))).toEqual({
        status: 200,
        body: 'handled',
      })
      expect(handled).toEqual(['http://example.com/a'])
    } finally {
      await loopback.close()
    }
  })

  it('takes its last port again when free, so running processes keep their URL', async () => {
    const first = await openLoopback(TOKEN, 0, handlers)
    const port = first.port
    await first.close()
    const again = await openLoopback(TOKEN, port, handlers)
    expect(again.port).toBe(port)
    const busy = await openLoopback(TOKEN, port, handlers)
    expect(busy.port).not.toBe(port)
    await Promise.all([again.close(), busy.close()])
  })
})

describe('the switch', () => {
  const app = createApp()
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'seti-proxy-switch-'))
  afterAll(() => {
    fs.rmSync(root, { recursive: true, force: true })
  })

  const patch = async (id: string, auth: Record<string, string>, on: boolean) =>
    app.request(`/api/tasks/${id}`, {
      method: 'PATCH',
      headers: { host: 'localhost', 'content-type': 'application/json', ...auth },
      body: JSON.stringify({ unsandboxed_proxy: on }),
    })

  it("is the user's alone, audited, and refused to the EA", async () => {
    const id = `proxy-switch-${randomUUID()}`
    await tasks.insert({ id, title: id, repo_id: null, cwd: root, worktree: false, pr_urls: [], sandbox: false })
    expect((await patch(id, EA_AUTH, true)).status).toBe(403)
    expect((await tasks.get(id))?.unsandboxed_proxy).toBe(false)
    expect((await patch(id, USER_AUTH, true)).status).toBe(200)
    expect((await tasks.get(id))?.unsandboxed_proxy).toBe(true)
    const events = await sql<{ detail: string }[]>`SELECT detail FROM audit_event WHERE subject_id = ${id}`
    expect(events.map((event) => JSON.parse(event.detail) as unknown)).toContainEqual({
      title: id,
      unsandboxed_proxy: true,
    })
  })
})
