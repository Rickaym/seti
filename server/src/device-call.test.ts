import { generateKeyPairSync, randomBytes, type KeyObject } from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import { join } from 'node:path'
import type { CallHold, DeviceCall, DevicePaired, PairingCode } from '@seti/shared'
import type { Hono } from 'hono'
import { SignJWT } from 'jose'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { createApp } from './app.js'
import { auditEvents } from './store/audit.js'
import { USER_AUTH } from './test-auth.js'

vi.mock('./runner.js', () => ({
  runTurn: () => undefined,
  stopTurn: async () => Promise.resolve(),
  endSession: async () => Promise.resolve(),
  isRunning: () => false,
  registerContextProvider: () => undefined,
  registerSessionMcpServers: () => undefined,
  registerTurnPreface: () => undefined,
  onTurnEnd: () => undefined,
  subscribe: () => () => undefined,
  openQuerySince: () => null,
}))

const HOST = '127.0.0.1:3006'
const LOCAL = { host: HOST, origin: `http://${HOST}`, ...USER_AUTH }
let live = true
const ea = http.createServer((req, res) => {
  if (req.method === 'DELETE') {
    live = false
  }
  res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ live }))
})
let app: Hono
const scratch = fs.mkdtempSync(join(os.tmpdir(), 'seti-ea-call-'))
const SOCKET = join(scratch, 'ea.sock')

beforeAll(async () => {
  await new Promise<void>((resolve) => ea.listen(SOCKET, resolve))
  fs.chmodSync(SOCKET, 0o600)
  app = createApp(undefined, SOCKET)
})
afterAll(() => {
  ea.close()
  fs.rmSync(scratch, { recursive: true, force: true })
})

async function send(route: string, headers: Record<string, string>, body?: unknown) {
  const [method = 'GET', path = '/'] = route.split(' ')
  const json = body === undefined ? {} : { 'content-type': 'application/json' }
  return app.request(path, { method, headers: { host: HOST, ...headers, ...json }, body: JSON.stringify(body) })
}

async function data<T>(res: Response): Promise<T> {
  expect(res.status, await res.clone().text()).toBe(200)
  return ((await res.json()) as { data: T }).data
}

async function pair(): Promise<{ id: string; key: KeyObject }> {
  const { code } = await data<PairingCode>(await send('POST /api/devices/pairing', LOCAL, {}))
  const keys = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  const public_key = keys.publicKey.export({ type: 'spki', format: 'der' }).toString('base64url')
  const body = { code, name: 'Pixel', platform: 'android', public_key }
  const paired = await data<DevicePaired>(await send('POST /api/devices/pair', {}, body))
  expect(paired.scopes).toEqual(['widget', 'call'])
  return { id: paired.device_id, key: keys.privateKey }
}

async function proven(phone: { id: string; key: KeyObject }, route: string) {
  const [htm = 'GET', path = '/'] = route.split(' ')
  const jws = await new SignJWT({
    htm,
    htu: `http://${HOST}${path.split('?')[0] ?? path}`,
    jti: randomBytes(16).toString('base64url'),
  })
    .setProtectedHeader({ alg: 'ES256', typ: 'seti-device+jwt', kid: phone.id })
    .setIssuedAt()
    .sign(phone.key)
  return send(route, { authorization: `SetiDevice ${jws}` }, htm === 'GET' ? undefined : {})
}

describe('the app holding an EA call', () => {
  it('reads the call, shows the hold to the page, hangs up, and audits each step', async () => {
    const phone = await pair()
    live = true
    expect(await data<DeviceCall>(await proven(phone, 'GET /api/devices/call?notifies=off'))).toEqual({ live: true })
    expect(await auditEvents.latest('ea.call_hold')).toMatchObject({ detail: { action: 'start', device_id: phone.id } })
    const hold = await data<CallHold>(await send('GET /api/devices/call/hold', LOCAL))
    expect(hold).toEqual({ held: true, device: 'Pixel', notifies: false })

    expect(await data<DeviceCall>(await proven(phone, 'POST /api/devices/call/hangup'))).toEqual({ live: false })
    expect(live).toBe(false)
    expect(await auditEvents.latest('ea.call_hold')).toMatchObject({ detail: { action: 'hangup' } })
    expect((await data<CallHold>(await send('GET /api/devices/call/hold', LOCAL))).held).toBe(false)
  })

  it('answers only a paired device, which reaches nothing else of the page', async () => {
    expect((await send('GET /api/devices/call', LOCAL)).status).toBe(403)
    expect((await send('POST /api/devices/call/hangup', LOCAL, {})).status).toBe(403)
    const phone = await pair()
    expect((await proven(phone, 'GET /api/devices/call/hold')).status).toBe(403)
    expect((await proven(phone, 'GET /api/ea/history')).status).toBe(403)
  })

  it('records a release once', async () => {
    const phone = await pair()
    live = true
    await data<DeviceCall>(await proven(phone, 'GET /api/devices/call'))
    await data<DeviceCall>(await proven(phone, 'POST /api/devices/call/release'))
    expect(await auditEvents.latest('ea.call_hold')).toMatchObject({ detail: { action: 'stop' } })
  })
})
