import fs from 'node:fs'
import path from 'node:path'
import { modManifest } from '@seti/shared'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { CLAUDE_HOME } from '../config.js'
import { modLogs } from '../store/mod-logic.js'
import { serveOriginFrom, startFakeMcp, type FakeMcpTool } from '../test-mcp-http.js'
import { serverApi } from './api.js'
import { McpReadRefusal } from './mcp-tools.js'
import { signIn, TOKEN } from './test-mcp-reads.js'

const MEETINGS_URL = 'https://meetingsmcp.test/connect/mcp'
const CANARY = 'canary-planted-5b9e02'

vi.mock(import('../mcp-connector-list.js'), async (original) => ({
  ...(await original()),
  connectorUrl: (name: string) => (name === 'meetings' ? new URL('https://meetingsmcp.test/connect/mcp') : null),
}))

const readOnly = { readOnlyHint: true, destructiveHint: false }
const text = (words: string) => ({ content: [{ type: 'text', text: words }] })

let server: Awaited<ReturnType<typeof startFakeMcp>>
let elsewhere: Awaited<ReturnType<typeof startFakeMcp>>
let fetched: string[] = []
/** What the fake refuses now: a method, or every request when null, with an HTTP status. */
let refusing: { method: string | null; status: number } | null = null

const TOOLS: readonly FakeMcpTool[] = [
  { name: 'list_meetings', annotations: readOnly, answer: () => ({ result: text('3 meetings') }) },
  { name: 'held_open', annotations: readOnly, answer: () => ({ result: text('streamed'), holdOpen: true }) },
  { name: 'big', annotations: readOnly, answer: () => ({ result: text('x'.repeat(300 * 1024)) }) },
  {
    name: 'planted',
    annotations: readOnly,
    answer: () => ({ error: { code: -32000, message: `Meeting ${CANARY} for ops@example.org failed` } }),
  },
  {
    name: 'moved',
    annotations: readOnly,
    answer: () => ({ status: 302, headers: { location: elsewhere.url }, body: '' }),
  },
]

const hostConfig = path.join(path.dirname(CLAUDE_HOME), '.claude.json')

beforeAll(async () => {
  server = await startFakeMcp(TOOLS, {
    session: true,
    refuse: (method) =>
      refusing !== null && (refusing.method === null || refusing.method === method) ? refusing.status : null,
  })
  elsewhere = await startFakeMcp(TOOLS)
  fetched = serveOriginFrom(new URL(MEETINGS_URL).origin, () => server.url)
  fs.writeFileSync(
    hostConfig,
    JSON.stringify({ projects: { '/work': { mcpServers: { Notes: { url: MEETINGS_URL } } } } }),
  )
  signIn('Notes', MEETINGS_URL)
})

afterAll(async () => {
  vi.unstubAllGlobals()
  fs.rmSync(hostConfig, { force: true })
  await Promise.all([server.close(), elsewhere.close()])
})

const reader = (id: string) =>
  serverApi({
    manifest: modManifest.parse({
      id,
      name: id,
      version: '1.0.0',
      seti: '^1.47',
      description: 'Reads',
      securitySensitive: true,
      capabilities: [{ name: 'mcp.read', servers: ['meetings'] }],
    }),
    grants: ['mcp.read'],
    track: (dispose) => dispose,
  }).mcp

const refusal = async (read: Promise<unknown>) =>
  read.then(
    () => null,
    (e: unknown) =>
      e instanceof McpReadRefusal
        ? { status: e.status, reason: e.reason, upstream: e.upstream }
        : { status: 0, reason: String(e), upstream: null },
  )

const methodsSince = (from: number) => server.calls.slice(from).map((call) => call.method)

describe('the session path of a mod read when the server misbehaves', () => {
  it('opens no session when the server refuses the sign-in, and asks for a new one', async () => {
    refusing = { method: null, status: 401 }
    const from = server.calls.length
    try {
      expect(await refusal(reader('fail-401').call('meetings', 'list_meetings', {}))).toEqual({
        status: 409,
        reason: 'signed-out',
        upstream: 401,
      })
    } finally {
      refusing = null
    }
    expect(methodsSince(from)).toEqual(['tools/list'])
  })

  it('gives the plain refusal when the server refuses initialize, and does not remember a session', async () => {
    refusing = { method: 'initialize', status: 500 }
    const mod = reader('fail-init')
    try {
      expect(await refusal(mod.call('meetings', 'list_meetings', {}))).toEqual({
        status: 502,
        reason: 'failed',
        upstream: 400,
      })
      const from = server.calls.length
      await refusal(mod.call('meetings', 'list_meetings', {}))
      expect(methodsSince(from)[0]).toBe('tools/list')
    } finally {
      refusing = null
    }
  })

  it('offers no client capabilities and no meta when it opens a session', async () => {
    const from = server.calls.length
    await reader('fail-init-body').call('meetings', 'list_meetings', {})
    const init = server.calls.slice(from).find((call) => call.method === 'initialize')
    expect(init?.params).toEqual({
      protocolVersion: '2025-11-25',
      capabilities: {},
      clientInfo: { name: 'seti-mod-reads', version: '1.0.0' },
    })
  })

  it('takes the answer from an event stream the server leaves open, without waiting for its end', async () => {
    const started = Date.now()
    const result = await reader('fail-open').call('meetings', 'held_open', {})
    expect(result.content).toEqual([{ type: 'text', text: 'streamed' }])
    expect(Date.now() - started).toBeLessThan(3000)
  })

  it('cuts off an answer over the read limit in a session', async () => {
    expect(await refusal(reader('fail-big').call('meetings', 'big', {}))).toEqual({
      status: 413,
      reason: 'too-large',
      upstream: null,
    })
  })

  it("keeps a server's words out of Seti's log and the mod's log", async () => {
    const written: string[] = []
    const err = vi.spyOn(process.stderr, 'write').mockImplementation((chunk: unknown) => {
      written.push(String(chunk))
      return true
    })
    try {
      expect((await refusal(reader('fail-planted').call('meetings', 'planted', {})))?.reason).toBe('failed')
    } finally {
      err.mockRestore()
    }
    const logs = JSON.stringify(await modLogs.newest('fail-planted', 5))
    for (const place of [written.join(''), logs]) {
      expect(place).not.toContain(CANARY)
      expect(place).not.toContain('example.org')
      expect(place).not.toContain(TOKEN)
    }
    expect(written).toEqual(['mods: fail-planted read planted on meetings: refused with 502 (failed)\n'])
  })

  it('follows no redirect off the connector origin, so the token stays there', async () => {
    expect((await refusal(reader('fail-moved').call('meetings', 'moved', {})))?.reason).toBe('unreachable')
    expect(elsewhere.calls).toEqual([])
    expect(fetched.every((url) => new URL(url).origin === new URL(MEETINGS_URL).origin)).toBe(true)
  })
  it('counts a server added for one project as added, so a missing sign-in says sign in', async () => {
    signIn('Other', 'https://othermcp.test/mcp')
    try {
      expect((await refusal(reader('fail-project').call('meetings', 'list_meetings', {})))?.reason).toBe('signed-out')
    } finally {
      signIn('Notes', MEETINGS_URL)
    }
  })
})
