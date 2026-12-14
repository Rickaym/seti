import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import fs from 'node:fs'
import type { AddressInfo } from 'node:net'
import { serve, type WebSocketServerLike } from '@hono/node-server'
import type { AuthSessionInfo, NotificationPayload, NotificationStatus } from '@seti/shared'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { WebSocket, WebSocketServer } from 'ws'
import { createApp } from './app.js'
import { credential } from './credentials.js'
import { decrypt, browser as pushBrowser, subscription, type Browser } from './fake-push.js'
import { closeSessionHolds, holdForSession } from './session-holds.js'
import type * as TerminalIo from './terminal-io.js'

const scratch = await vi.hoisted(async () => {
  const { mkdtempSync, realpathSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const nodePath = await import('node:path')
  const root = realpathSync(mkdtempSync(nodePath.join(tmpdir(), 'seti-session-holds-')))
  process.env.SETI_HOME = nodePath.join(root, 'seti')
  process.env.SETI_CLAUDE_HOME = nodePath.join(root, 'claude')
  return root
})

vi.mock('./terminal-io.js', async (importOriginal) => ({
  ...(await importOriginal<typeof TerminalIo>()),
  loginShell: () => '/bin/bash',
}))

const app = createApp()
const sockets = new WebSocketServer({ noServer: true }) as unknown as WebSocketServerLike
const server = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 0, websocket: { server: sockets } })
let origin = ''

/** What the push service got, by endpoint; requests to Seti itself go through. */
const pushed = new Map<string, Buffer[]>()
const realFetch = globalThis.fetch

beforeAll(async () => {
  vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input)
    if (!url.startsWith('https://fcm.googleapis.com/')) {
      return realFetch(input, init)
    }
    const body = init?.body instanceof Uint8Array ? Buffer.from(init.body) : Buffer.alloc(0)
    pushed.set(url, [...(pushed.get(url) ?? []), body])
    return new Response(null, { status: 201 })
  })
  if (!server.listening) {
    await once(server, 'listening')
  }
  origin = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`
})

afterAll(() => {
  vi.unstubAllGlobals()
  server.close()
  fs.rmSync(scratch, { recursive: true, force: true })
})

/** A browser signed in with the local token; returns its session cookie. */
async function signIn(): Promise<string> {
  const res = await fetch(`${origin}/api/local-session`, {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify({ token: credential('local-token-user') ?? '' }),
  })
  expect(res.status).toBe(200)
  return (res.headers.get('set-cookie') ?? '').split(';')[0] ?? ''
}

const api = async (cookie: string, method: string, path: string, body?: unknown) =>
  fetch(`${origin}/api${path}`, {
    method,
    headers: { origin, cookie, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })

async function sessionOf(cookie: string): Promise<string> {
  const res = await api(cookie, 'GET', '/auth/sessions')
  const sessions = ((await res.json()) as { data: AuthSessionInfo[] }).data
  return sessions.find((session) => session.current)?.id ?? ''
}

async function terminal(cookie: string): Promise<WebSocket> {
  const url = `${origin.replace('http', 'ws')}/api/terminals/${randomUUID()}?cols=80&rows=24`
  const ws = new WebSocket(url, { headers: { origin, cookie } })
  await once(ws, 'open')
  return ws
}

async function stream(cookie: string): Promise<ReadableStreamDefaultReader<Uint8Array>> {
  const res = await api(cookie, 'GET', '/team/stream')
  expect(res.status).toBe(200)
  const reader = res.body?.getReader()
  if (reader === undefined) {
    throw new Error('The stream has no body')
  }
  await reader.read()
  return reader
}

/** The pushes a browser's subscription received, decrypted. */
const pushesTo = (b: Browser): NotificationPayload[] => (pushed.get(b.endpoint) ?? []).map((body) => decrypt(b, body))

/** Reads until the stream ends; true when it ends within `ms`. */
async function endsWithin(reader: ReadableStreamDefaultReader<Uint8Array>, ms: number): Promise<boolean> {
  const deadline = Date.now() + ms
  for (;;) {
    const left = deadline - Date.now()
    if (left <= 0) {
      return false
    }
    const next = await Promise.race([
      reader.read(),
      new Promise<null>((done) =>
        setTimeout(() => {
          done(null)
        }, left),
      ),
    ])
    if (next === null) {
      return false
    }
    if (next.done) {
      return true
    }
  }
}

describe('revoking a session', () => {
  it('closes the terminals and streams it holds open and drops its push, and spares the revoker', async () => {
    const keeper = await signIn()
    const victim = await signIn()
    const victimId = await sessionOf(victim)
    const [victimShell, keeperShell] = [await terminal(victim), await terminal(keeper)]
    const [victimStream, keeperStream] = [await stream(victim), await stream(keeper)]
    const phone = pushBrowser()
    const put = await api(victim, 'PUT', `/notifications/devices/${phone.id}`, {
      subscription: subscription(phone),
      label: 'Revoked phone',
    })
    expect(put.status).toBe(200)

    const shellClosed = once(victimShell, 'close')
    const revoked = await api(keeper, 'DELETE', `/auth/sessions/${victimId}`)
    expect(revoked.status).toBe(200)

    const [code] = (await Promise.race([
      shellClosed,
      new Promise((done) =>
        setTimeout(() => {
          done([0])
        }, 1000),
      ),
    ])) as [number]
    expect(code).toBe(1008)
    expect(await endsWithin(victimStream, 1000)).toBe(true)
    expect(keeperShell.readyState).toBe(WebSocket.OPEN)
    expect(await endsWithin(keeperStream, 300)).toBe(false)
    const status = ((await (await api(keeper, 'GET', '/notifications')).json()) as { data: NotificationStatus }).data
    expect(status.devices.map((device) => device.label)).not.toContain('Revoked phone')
    await expect
      .poll(() => pushesTo(phone).map((push) => push.title), { timeout: 2000 })
      .toContain('Browser signed out')
    expect((await api(victim, 'GET', '/system')).status).toBe(401)
    keeperShell.close()
    await keeperStream.cancel()
  })
})

/** What a terminal upgrade with the session cookie gets: 101 once open, else the HTTP status. */
async function upgradeStatus(cookie: string, from?: string): Promise<number> {
  const url = `${origin.replace('http', 'ws')}/api/terminals/${randomUUID()}?cols=80&rows=24`
  const ws = new WebSocket(url, { headers: { cookie, ...(from === undefined ? {} : { origin: from }) } })
  return new Promise((resolve, reject) => {
    ws.once('open', () => {
      ws.close()
      resolve(101)
    })
    ws.once('unexpected-response', (request, response) => {
      response.resume()
      request.destroy()
      resolve(response.statusCode ?? 0)
    })
    ws.once('error', reject)
  })
}

describe('a terminal socket', () => {
  it('opens only from the exact origin Seti is served on, never from another loopback port', async () => {
    const cookie = await signIn()
    const { port } = new URL(origin)
    expect(await upgradeStatus(cookie, `http://127.0.0.1:${String(Number(port) + 1)}`)).toBe(403)
    expect(await upgradeStatus(cookie, `http://localhost:${port}`)).toBe(403)
    expect(await upgradeStatus(cookie, `https://127.0.0.1:${port}`)).toBe(403)
    expect(await upgradeStatus(cookie)).toBe(403)
    expect(await upgradeStatus(cookie, origin)).toBe(101)
  })
})

describe('a connection that registers after its session ended', () => {
  it('closes at once, and leaves connections of other sessions alone', async () => {
    closeSessionHolds(['ended-session-1'])
    const late = vi.fn()
    const other = vi.fn()
    holdForSession('ended-session-1', late)
    const release = holdForSession('live-session-1', other)
    await Promise.resolve()
    expect(late).toHaveBeenCalledOnce()
    expect(other).not.toHaveBeenCalled()
    release()
  })
})
