import { localServerNote, type McpConnector, type McpServer } from '@seti/shared'
import { Plus } from 'lucide-react'
import { useState } from 'react'
import { CardNote } from '@/components/CardNote'
import { Hint } from '@/components/Hint'
import { Button } from '@/components/ui/button'
import { usePolled } from '@/hooks/usePolled'
import { toast } from '@/lib/toast'
import { DefaultSwitch } from '@/panels/access/DefaultSwitch'
import { useMarks } from '@/panels/mcp/marks'
import { useMcpSelection } from '@/panels/mcp/selection'
import { statuses } from '../settings/integration-accounts'
import { ClientSecretNote } from './ClientSecretNote'
import { ConnectorCatalogDialog } from './ConnectorCatalogDialog'
import { HostSwitch } from './HostSwitch'
import { McpAuthDialog } from './McpAuthDialog'
import { McpServerDialog } from './McpServerDialog'
import { Section } from './Section'
import { ServerActions } from './ServerActions'
import { ServerList } from './ServerList'
import { TreatAsButton } from './TreatAs'
import { manualServers, type ServerView } from './filter'

export function McpSection({
  views: allViews,
  searching,
  onReload,
  onRefresh,
}: {
  views: ServerView[]
  searching: boolean
  onReload: () => void
  onRefresh: () => void
}) {
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set())
  const [adding, setAdding] = useState<'catalog' | { preset: McpConnector | undefined } | null>(null)
  const [signingIn, setSigningIn] = useState<McpServer | null>(null)
  const selection = useMcpSelection()
  const { data, error } = usePolled(statuses)
  const views = data === undefined ? [] : manualServers(allViews, data)
  const empty = searching
    ? 'No matching servers or tools.'
    : 'No custom servers. Manage Gmail, Slack and WhatsApp in Integrations.'
  const marking = useMarks()
  const entries = new Map((selection.entries ?? []).map((entry) => [entry.name, entry]))

  const toggle = (name: string) => {
    const next = new Set(expanded)
    if (!next.delete(name)) {
      next.add(name)
    }
    setExpanded(next)
  }

  return (
    <>
      <Section
        title="MCP servers"
        count={views.length}
        actions={
          <Hint text="Add a common connector, an MCP Registry server or your own">
            <Button
              type="button"
              variant="outline"
              size="xs"
              aria-label="Add MCP server"
              onClick={() => {
                setAdding('catalog')
              }}
            >
              <Plus />
              Add server
            </Button>
          </Hint>
        }
      >
        {data === undefined || views.length === 0 ? (
          <CardNote>{data === undefined ? (error ?? 'Checking managed accounts...') : empty}</CardNote>
        ) : (
          <ServerList
            views={views}
            expanded={expanded}
            onToggle={toggle}
            onAuthenticate={setSigningIn}
            secretNote={(server) => <ClientSecretNote server={server} onSaved={onRefresh} />}
            actions={(server) => {
              const entry = entries.get(server.name)
              const localTo = entry?.local_to ?? []
              const host = entry?.host ?? null
              const mark = marking.marks.get(server.name)
              return (
                <>
                  {localTo.length > 0 && (
                    <span className="mr-2 max-w-56 truncate text-meta text-muted-foreground">
                      {localServerNote(localTo, entry?.default_enabled ?? false)}
                    </span>
                  )}
                  {mark !== undefined && (
                    <TreatAsButton
                      mark={mark}
                      onSave={async (input) => {
                        const saved = await marking.save(server.name, input)
                        if (saved) {
                          onReload()
                        }
                        return saved
                      }}
                    />
                  )}
                  {host !== null && (
                    <HostSwitch
                      name={server.name}
                      state={host}
                      onChange={(on) => void selection.saveHost(server.name, on).then(onReload)}
                    />
                  )}
                  <DefaultSwitch
                    name={server.name}
                    enabled={entry?.default_enabled ?? true}
                    onChange={(enabled) => void selection.saveDefault(server.name, enabled)}
                  />
                  <ServerActions
                    server={server}
                    onAuthenticate={() => {
                      setSigningIn(server)
                    }}
                    onReconnected={onReload}
                    onRemoved={onRefresh}
                  />
                </>
              )
            }}
          />
        )}
      </Section>
      {adding === 'catalog' && (
        <ConnectorCatalogDialog
          onClose={() => {
            setAdding(null)
          }}
          onPick={(preset) => {
            setAdding({ preset })
          }}
          onInstalled={() => {
            statuses.refresh()
            setAdding(null)
            onRefresh()
          }}
        />
      )}
      {adding !== null && adding !== 'catalog' && (
        <McpServerDialog
          preset={adding.preset}
          onClose={() => {
            setAdding(null)
          }}
          onSaved={(change) => {
            statuses.refresh()
            setAdding(null)
            toast.success(`Added ${change.name} to the ${change.scope} config`)
            onRefresh()
          }}
        />
      )}
      {signingIn !== null && (
        <McpAuthDialog
          serverName={signingIn.name}
          onClose={() => {
            setSigningIn(null)
          }}
          onDone={onRefresh}
        />
      )}
    </>
  )
}
