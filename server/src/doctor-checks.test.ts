import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { describe, expect, it } from 'vitest'
import { claudeChecks, eaSocketChecks } from './doctor-checks.js'

describe('claudeChecks', () => {
  it('reports a missing Claude login as the next step, not a problem', async () => {
    const login = (await claudeChecks(false)).find((check) => check.label === 'no Claude login found')
    expect(login?.state).toBe(process.platform === 'darwin' ? 'info' : 'warn')
    expect(login?.fix).toMatch(/^Next: run `claude` and \/login/)
  })

  it('accepts a long-lived token from Settings, Credentials', async () => {
    const checks = await claudeChecks(true)
    expect(checks.some((check) => check.state === 'ok' && check.label.startsWith('long-lived token'))).toBe(true)
  })
})

describe('eaSocketChecks', () => {
  const SOCKET = '/srv/seti/run/ea.sock'

  const checksAgainst = async (health: object) => {
    const server = http.createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify(health))
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    try {
      return await eaSocketChecks(`http://127.0.0.1:${String((server.address() as AddressInfo).port)}`, SOCKET)
    } finally {
      server.close()
    }
  }

  it('flags an EA that takes its provider on another socket, or cannot take it', async () => {
    const moved = await checksAgainst({ provider_socket: '/home/u/.seti/run/ea.sock', provider_problem: null })
    expect(moved[0]?.state).toBe('warn')
    expect(moved[0]?.label).toContain('but Seti sends it to /srv')
    const broken = await checksAgainst({ provider_socket: SOCKET, provider_problem: 'path too long' })
    expect(broken).toMatchObject([{ state: 'warn', label: 'the EA cannot take provider changes: path too long' }])
    expect(await checksAgainst({ provider_socket: SOCKET, provider_problem: null })).toMatchObject([{ state: 'ok' }])
    expect(await eaSocketChecks('http://127.0.0.1:1', SOCKET)).toEqual([])
  })
})
