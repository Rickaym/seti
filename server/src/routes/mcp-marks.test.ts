import fs from 'node:fs'
import path from 'node:path'
import type { McpMark } from '@seti/shared'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import type * as Access from '../access.js'
import { createApp } from '../app.js'
import { mcpMarks } from '../store/mcp-host.js'
import { userApi } from '../test-api.js'
import { EA_AUTH } from '../test-auth.js'

const scratch = await vi.hoisted(async () => {
  const { mkdtempSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const nodePath = await import('node:path')
  const root = mkdtempSync(nodePath.join(tmpdir(), 'seti-mark-routes-'))
  process.env.SETI_HOME = nodePath.join(root, 'seti')
  process.env.SETI_CLAUDE_HOME = nodePath.join(root, 'claude')
  return root
})

const source = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }))

vi.mock('../access.js', async (importOriginal) => {
  const real = await importOriginal<typeof Access>()
  return { ...real, currentRequestSource: () => source.current ?? real.currentRequestSource() }
})

afterEach(() => {
  source.current = null
})

afterAll(() => {
  fs.rmSync(scratch, { recursive: true, force: true })
})

fs.writeFileSync(
  path.join(scratch, '.claude.json'),
  JSON.stringify({ mcpServers: { chat: { type: 'http', url: 'https://chat.example.com/mcp' } } }),
)

const app = createApp()
const { send } = userApi(app)
const MAIL = { service: 'mail', tools: { send: ['post_note'], read: [], thread: [], manage: [] }, fields: {} }

describe('the mark routes', () => {
  it('let the user mark and unmark a server of their config', async () => {
    const marked = await send<McpMark[]>('PUT', '/mcp/marks/chat', MAIL)
    expect(marked.status).toBe(200)
    expect(marked.data.find((one) => one.name === 'chat')).toMatchObject({ state: 'on', service: 'mail' })
    const cleared = await send<McpMark[]>('DELETE', '/mcp/marks/chat')
    expect(cleared.data.find((one) => one.name === 'chat')).toMatchObject({ state: 'off', service: null })
  })

  it('refuse a body with a pattern, an unknown part or a stray key', async () => {
    const wild = { ...MAIL, tools: { ...MAIL.tools, read: ['*'] } }
    expect((await send('PUT', '/mcp/marks/chat', wild)).status).toBe(400)
    expect((await send('PUT', '/mcp/marks/chat', { ...MAIL, fields: { sender: 'from' } })).status).toBe(400)
    expect((await send('PUT', '/mcp/marks/chat', { service: 'slack-client', tools: MAIL.tools })).status).toBe(400)
    expect((await send('PUT', '/mcp/marks/chat', { ...MAIL, service: 'sms' })).status).toBe(400)
    expect(await mcpMarks.all()).toEqual([])
  })

  it('refuse the EA and paired devices, and store nothing', async () => {
    expect((await send('PUT', '/mcp/marks/chat', MAIL, EA_AUTH)).status).toBe(403)
    source.current = { via: 'device', deviceId: 'd1', name: 'Phone', scopes: ['widget'], showNames: false }
    expect((await send('PUT', '/mcp/marks/chat', MAIL)).status).toBe(403)
    expect((await send('DELETE', '/mcp/marks/chat')).status).toBe(403)
    expect(await mcpMarks.all()).toEqual([])
  })
})
