import fs from 'node:fs'
import path from 'node:path'
import { modManifest } from '@seti/shared'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { CLAUDE_HOME } from '../config.js'
import { modLogs } from '../store/mod-logic.js'
import { FAKE_SESSION, serveOriginFrom, startFakeMcp, type FakeMcpTool } from '../test-mcp-http.js'
import { serverApi } from './api.js'
import { McpReadRefusal } from './mcp-tools.js'
import { signIn, TOKEN } from './test-mcp-reads.js'

const MEETINGS_URL = 'https://meetingsmcp.test/connect/mcp'
const CANARY = 'canary-meeting-9e41b7'

vi.mock(import('../mcp-connector-list.js'), async (original) => ({
  ...(await original()),
  connectorUrl: (name: string) => (name === 'meetings' ? new URL('https://meetingsmcp.test/connect/mcp') : null),
}))

vi.mock(import('./mcp-tools.js'), async (original) => {
  const actual = await original()
  return { ...actual, MCP_READ_LIMITS: { ...actual.MCP_READ_LIMITS, timeoutMs: 1000 } }
})

const readOnly = { readOnlyHint: true, destructiveHint: false }
const text = (words: string) => ({ content: [{ type: 'text', text: words }] })

const TOOLS: readonly FakeMcpTool[] = [
  { name: 'list_meetings', annotations: readOnly, answer: () => ({ result: text(CANARY) }) },
  { name: 'add_note', annotations: { readOnlyHint: false }, answer: () => ({ result: text('added') }) },
  { name: 'broken', annotations: readOnly, answer: () => ({ status: 500, body: `upstream lost ${CANARY}` }) },
  { name: 'slow', annotations: readOnly, answer: () => ({ result: text('late'), delayMs: 3000 }) },
]

let server: Awaited<ReturnType<typeof startFakeMcp>>
const hostConfig = path.join(path.dirname(CLAUDE_HOME), '.claude.json')

/** The user's own MCP servers in the host's Claude Code config, by the names they chose. */
const addServers = (servers: Record<string, unknown>) => {
  fs.writeFileSync(hostConfig, JSON.stringify({ mcpServers: servers }))
}

beforeAll(async () => {
  server = await startFakeMcp(TOOLS, { session: true })
  serveOriginFrom(new URL(MEETINGS_URL).origin, () => server.url)
  addServers({ MeetingNotes: { type: 'http', url: MEETINGS_URL } })
  signIn('MeetingNotes', MEETINGS_URL)
})

afterAll(async () => {
  vi.unstubAllGlobals()
  fs.rmSync(hostConfig, { force: true })
  await server.close()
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

/** The status and reason of a refused read; null when the read went through. */
const refusal = async (read: Promise<unknown>) =>
  read.then(
    () => null,
    (e: unknown) =>
      e instanceof McpReadRefusal ? { status: e.status, reason: e.reason } : { status: 0, reason: String(e) },
  )

describe('a mod reading a server that speaks the older MCP revisions', () => {
  it('opens a session when the server refuses a stateless request, reads in it and ends it', async () => {
    const from = server.calls.length
    const result = await reader('session-ok').call('meetings', 'list_meetings', {})
    expect(result.content).toEqual([{ type: 'text', text: CANARY }])
    const calls = server.calls.slice(from)
    expect(calls.map((call) => call.method)).toEqual([
      'tools/list',
      'initialize',
      'notifications/initialized',
      'tools/list',
      'tools/call',
      'DELETE',
    ])
    expect(calls[0]).toMatchObject({ session: undefined, version: '2026-07-28' })
    for (const call of calls.slice(2)) {
      expect(call).toMatchObject({ session: FAKE_SESSION, version: '2025-06-18', auth: `Bearer ${TOKEN}` })
    }
    expect(server.ended.at(-1)).toBe(FAKE_SESSION)
  })

  it('goes straight to a session on the next read, with the tool list it keeps for a minute', async () => {
    const from = server.calls.length
    await reader('session-again').call('meetings', 'list_meetings', {})
    expect(server.calls.slice(from).map((call) => call.method)).toEqual([
      'initialize',
      'notifications/initialized',
      'tools/call',
      'DELETE',
    ])
  })

  it('finds the server at the connector address whatever name the user gave it', async () => {
    addServers({ 'Work meetings': { type: 'http', url: `${MEETINGS_URL}/` } })
    signIn('Work meetings', `${MEETINGS_URL}/`)
    try {
      expect(await refusal(reader('session-named').call('meetings', 'list_meetings', {}))).toBeNull()
    } finally {
      addServers({ MeetingNotes: { type: 'http', url: MEETINGS_URL } })
      signIn('MeetingNotes', MEETINGS_URL)
    }
  })

  it('tells a server the user has not added from one they have not signed in to', async () => {
    const mod = reader('session-missing')
    signIn('Elsewhere', 'https://othermcp.test/mcp')
    try {
      expect(await refusal(mod.call('meetings', 'list_meetings', {}))).toEqual({ status: 409, reason: 'signed-out' })
      addServers({ Other: { type: 'http', url: 'https://meetingsmcp.test/other/mcp' } })
      expect(await refusal(mod.call('meetings', 'list_meetings', {}))).toEqual({ status: 404, reason: 'not-added' })
    } finally {
      addServers({ MeetingNotes: { type: 'http', url: MEETINGS_URL } })
      signIn('MeetingNotes', MEETINGS_URL)
    }
  })

  it.each([
    ['add_note', 403, 'not-read-only'],
    ['drop_all', 404, 'not-listed'],
    ['broken', 502, 'failed'],
    ['slow', 504, 'timeout'],
  ])('refuses %s with a reason the mod can word', async (tool, status, reason) => {
    expect(await refusal(reader(`session-${tool.replace('_', '-')}`).call('meetings', tool, {}))).toEqual({
      status,
      reason,
    })
  })

  it("writes one line to Seti's log when a read starts failing and one when it recovers", async () => {
    const written: string[] = []
    const err = vi.spyOn(process.stderr, 'write').mockImplementation((chunk: unknown) => {
      written.push(String(chunk))
      return true
    })
    const mod = reader('session-logs')
    try {
      await refusal(mod.call('meetings', 'broken', {}))
      await refusal(mod.call('meetings', 'broken', {}))
      await mod.call('meetings', 'list_meetings', {})
    } finally {
      err.mockRestore()
    }
    expect(written).toEqual([
      'mods: session-logs read broken on meetings: refused with 502 (failed, server HTTP 500)\n',
      'mods: session-logs read list_meetings on meetings: ok\n',
    ])
    const lines = (await modLogs.newest('session-logs', 3)).map((line) => line.line)
    expect(lines[1]).toMatch(/^Read broken on meetings: refused with 502 \(failed, server HTTP 500\) in \d+ ms$/)
    expect(JSON.stringify(lines)).not.toContain(CANARY)
  })
})
