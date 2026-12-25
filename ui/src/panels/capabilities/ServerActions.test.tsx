import type { McpServer } from '@seti/shared'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { ConfirmContext } from '@/components/ui/confirm-context'
import { TooltipProvider } from '@/components/ui/tooltip'
import { ServerActions } from './ServerActions'
import { ServerList } from './ServerList'
import { filterServers, manualServers } from './filter'

vi.mock('@/lib/route', () => ({ navigate: vi.fn() }))

function row(overrides: Partial<McpServer>, managed = false) {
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
          views={manualServers(filterServers([server], ''), [
            {
              provider: 'slack',
              servers: ['personal'],
              drivers: [{ name: 'personal', managed, source: 'user', revision: 'test' }],
              host_required: [],
              replies: true,
              following: 1,
              dms: false,
              groups: false,
              last_event_at: null,
            },
          ])}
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

it('moves a managed server out of custom settings while leaving manual management reversible', () => {
  expect(row({ recognised_as: 'slack-client' }, true)).not.toContain('read_chat')
  expect(row({ recognised_as: 'slack-client' })).toContain('Remove personal')
  expect(row({ scope: 'project' }, true)).toContain('Remove personal')
  expect(row({ source: 'plugin' }, true)).toContain('Cannot remove personal')
})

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
