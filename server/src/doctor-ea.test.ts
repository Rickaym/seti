import fs from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { eaSocketChecks } from './doctor-ea.js'

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'seti-doctor-ea-'))
const SOCKET = path.join(scratch, 'ea.sock')
const HEALTH = { ok: true, configured: true, missing: [], model: 'm', turn: false }

afterAll(() => {
  fs.rmSync(scratch, { recursive: true, force: true })
})

interface Heard {
  auth: string | undefined
}

/** An EA that answers `health` on `where`, a socket path or a free loopback port. */
async function withEa<T>(where: string | null, health: object, run: (url: string) => Promise<T>) {
  const heard: Heard[] = []
  const server = http.createServer((req, res) => {
    heard.push({ auth: req.headers.authorization })
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(health))
  })
  await new Promise<void>((resolve) =>
    where === null ? server.listen(0, '127.0.0.1', resolve) : server.listen(where, resolve),
  )
  if (where !== null) {
    fs.chmodSync(where, 0o600)
  }
  const address = server.address()
  const url = where === null ? `http://127.0.0.1:${String((address as AddressInfo).port)}` : 'http://127.0.0.1:1'
  try {
    return { result: await run(url), heard }
  } finally {
    await new Promise((resolve) => server.close(resolve))
  }
}

describe('eaSocketChecks', () => {
  it('finds the EA on its socket and sends it no token', async () => {
    const { result, heard } = await withEa(SOCKET, HEALTH, async (url) => eaSocketChecks(url, SOCKET))
    expect(result).toEqual([expect.objectContaining({ state: 'ok', label: `the EA answers on ${SOCKET}` })])
    expect(heard).toEqual([{ auth: undefined }])
  })

  it('names the socket an EA listens on instead, or why it cannot listen, from its TCP health', async () => {
    const moved = { ...HEALTH, provider_socket: '/home/u/.seti/run/ea.sock', provider_problem: null }
    const elsewhere = await withEa(null, moved, async (url) => eaSocketChecks(url, SOCKET))
    expect(elsewhere.result[0]?.state).toBe('warn')
    expect(elsewhere.result[0]?.label).toContain(`but Seti reaches it on ${SOCKET}`)
    expect(elsewhere.heard).toEqual([{ auth: undefined }])
    const broken = { ...HEALTH, provider_socket: SOCKET, provider_problem: 'path too long' }
    const cannot = await withEa(null, broken, async (url) => eaSocketChecks(url, SOCKET))
    expect(cannot.result).toMatchObject([{ state: 'warn', label: 'Seti cannot reach the EA: path too long' }])
  })

  it('says the EA does not answer when nothing listens, and refuses a socket others can reach', async () => {
    expect(await eaSocketChecks('http://127.0.0.1:1', SOCKET)).toMatchObject([{ state: 'info' }])
    const { result, heard } = await withEa(SOCKET, HEALTH, async (url) => {
      fs.chmodSync(SOCKET, 0o660)
      return eaSocketChecks(url, SOCKET)
    })
    expect(result).toMatchObject([
      { state: 'fail', label: `Seti sends the EA nothing: Other users can reach the socket ${SOCKET}` },
    ])
    expect(heard).toEqual([])
  })
})
