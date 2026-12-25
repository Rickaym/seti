import type { IntegrationStatus, McpServer } from '@seti/shared'
import { Fold } from '@/components/Fold'
import { RecognisedTag } from '@/panels/capabilities/RecognisedTag'
import { RuntimeTag } from '@/panels/capabilities/RuntimeTag'
import { matchesAccount } from './account-status'

type Provider = IntegrationStatus['provider']

function matches(server: McpServer, provider: Provider) {
  if (provider !== 'whatsapp') {
    return matchesAccount(server, provider)
  }
  return server.scope === 'user' && server.transport?.type === 'stdio' && server.recognised_as === 'whatsapp'
}

/** Show only tools from this account. A same-named project server cannot supply its tool list. */
export function IntegrationTools({ server, provider }: { server: McpServer; provider: Provider }) {
  if (!matches(server, provider) || server.tools.length === 0) {
    return null
  }
  return (
    <div className="flex flex-wrap items-start gap-x-3">
      <RecognisedTag recognised={server.recognised_as} />
      <RuntimeTag usable={server.runtimes} />
      <Fold summary={`${String(server.tools.length)} ${server.tools.length === 1 ? 'tool' : 'tools'}`}>
        <ul
          aria-label={`${server.name} tools`}
          className="max-h-64 divide-y overflow-y-auto overscroll-contain wrap-anywhere"
        >
          {server.tools.map((tool) => (
            <li key={tool.name} className="py-2">
              <div className="flex flex-wrap items-baseline gap-x-2">
                <strong className="text-foreground">{tool.name}</strong>
                {tool.read_only && <span className="text-success">read-only</span>}
                {tool.destructive && <span className="text-destructive">destructive</span>}
                {tool.open_world && <span>open-world</span>}
              </div>
              {tool.description}
            </li>
          ))}
        </ul>
      </Fold>
    </div>
  )
}
