import type { McpServer } from '@seti/shared'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { IntegrationTools } from './IntegrationTools'

vi.mock('@/hooks/useRuntimes', () => ({ useRuntimes: () => ({}) }))

const server: McpServer = {
  name: 'chat',
  scope: 'user',
  source: 'user',
  transport: { type: 'stdio', target: 'whatsapp-mcp' },
  server_version: null,
  error: null,
  tools: [
    { name: 'read_chat', description: 'Read messages', read_only: true, destructive: false, open_world: false },
    { name: 'remove_chat', description: 'Remove chat', read_only: false, destructive: true, open_world: true },
  ],
  status: 'connected',
  sign_in: 'none',
  connector_id: null,
  recognised_as: 'whatsapp',
}

it('keeps the tool list folded and preserves the tool descriptions and warnings', () => {
  const html = renderToStaticMarkup(<IntegrationTools server={server} provider="whatsapp" />)
  expect(html).toContain('2 tools')
  expect(html).not.toContain(' open=""')
  expect(html).toContain('read_chat')
  expect(html).toContain('Read messages')
  expect(html).toContain('read-only')
  expect(html).toContain('remove_chat')
  expect(html).toContain('destructive')
  expect(html).toContain('open-world')
})

it.each(['local', 'project'])('never lists %s tools shadowing a WhatsApp bridge', (scope) => {
  expect(renderToStaticMarkup(<IntegrationTools server={{ ...server, scope }} provider="whatsapp" />)).toBe('')
})

it('only shows the selected service and supports a marked personal Slack account', () => {
  const slack = { ...server, recognised_as: 'slack-client' as const }
  expect(renderToStaticMarkup(<IntegrationTools server={slack} provider="gmail" />)).toBe('')
  expect(renderToStaticMarkup(<IntegrationTools server={slack} provider="slack" />)).toContain('read_chat')
})
