import type { McpServer } from '@seti/shared'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { ConfirmContext } from '@/components/ui/confirm-context'
import { TooltipProvider } from '@/components/ui/tooltip'
import { ServerActions } from './ServerActions'
import { ServerList } from './ServerList'
import { filterServers } from './filter'

vi.mock('@/lib/route', () => ({ navigate: vi.fn() }))

function row(overrides: Partial<McpServer>) {
  const server: McpServer = {
    name: 'personal',
    source: 'user',
    scope: 'user',
    status: 'connected',
    transport: { type: 'stdio', target: 'node' },
    sign_in: 'none',
    error: null,
    server_version: null,
    connector_id: null,
    tools: [
      { name: 'read_chat', description: 'Read messages', read_only: true, destructive: false, open_world: false },
    ],
    ...overrides,
  }
  return renderToStaticMarkup(
    <ConfirmContext.Provider value={vi.fn()}>
      <TooltipProvider>
        <ServerList
          views={filterServers([server], '')}
          expanded={new Set([server.name])}
          onToggle={vi.fn()}
          onAuthenticate={vi.fn()}
          secretNote={() => null}
          actions={(entry) => (
            <ServerActions server={entry} onAuthenticate={vi.fn()} onReconnected={vi.fn()} onRemoved={vi.fn()} />
          )}
        />
      </TooltipProvider>
    </ConfirmContext.Provider>,
  )
}

it.each(['whatsapp', 'slack-client'] as const)(
  'directs a recognised personal %s bridge to Integrations and keeps tool details',
  (recognised_as) => {
    const html = row({ recognised_as })
    expect(html).toContain('Compatibility bridge')
    expect(html).toContain('href="#settings/integrations"')
    expect(html).toContain('Manage in Integrations')
    expect(html).not.toContain('Remove personal')
    expect(html).toContain('Reconnect personal')
    expect(html).toContain('read_chat')
    expect(html).toContain('Read messages')
  },
)

it.each<Partial<McpServer>>([
  { recognised_as: 'whatsapp', scope: 'project' },
  { recognised_as: 'slack-client', scope: 'local' },
  { recognised_as: null, transport: { type: 'stdio', target: 'whatsapp-mcp' } },
  { recognised_as: 'marked-whatsapp' },
  { recognised_as: 'marked-slack' },
  { recognised_as: 'slack' },
  { recognised_as: 'gmail' },
  { recognised_as: 'slack-client', transport: { type: 'http', target: 'https://example.com' } },
  {},
])('keeps ordinary server management for %o', (overrides) => {
  const html = row(overrides)
  expect(html).not.toContain('Manage in Integrations')
  expect(html).toContain('Remove personal')
})

it('preserves the plugin removal guard even if the name matches a recognised client', () => {
  const html = row({ recognised_as: 'slack-client', source: 'plugin' })
  expect(html).not.toContain('Manage in Integrations')
  expect(html).toContain('Cannot remove personal')
})
