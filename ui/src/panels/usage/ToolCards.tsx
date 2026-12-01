import type { UsageRow, UsageServer } from '@seti/shared'
import { SettingsCard } from '@/panels/settings/layout'
import { UsageTable, type UsageColumn } from './UsageTable'
import { countLabel, share, shareLabel } from './format'

const nameColumn: UsageColumn<UsageRow> = {
  key: 'name',
  label: 'Tool',
  value: (row) => row.name,
  render: (row) => <span className="font-mono wrap-anywhere">{row.name}</span>,
}

const callColumns: UsageColumn<UsageRow>[] = [
  { key: 'calls', label: 'Calls', value: (row) => row.calls, render: (row) => countLabel(row.calls) },
  {
    key: 'errors',
    label: 'Errors',
    value: (row) => share(row.errors, row.calls),
    render: (row) => shareLabel(row.errors, row.calls),
  },
  { key: 'agents', label: 'Agents', value: (row) => row.agents, wide: true },
]

function Empty({ text }: { text: string }) {
  return <p className="px-3 py-2 text-muted-foreground">{text}</p>
}

/** A table of tools by calls and error rate: the runtime's own tools, or Seti's. */
export function ToolsCard({ title, rows, empty }: { title: string; rows: readonly UsageRow[]; empty: string }) {
  return (
    <SettingsCard title={title}>
      {rows.length === 0 ? (
        <Empty text={empty} />
      ) : (
        <UsageTable
          label={title}
          rows={rows}
          columns={[nameColumn, ...callColumns]}
          rowKey={(row) => row.name}
          bar={(row) => row.calls}
          sortBy="calls"
        />
      )}
    </SettingsCard>
  )
}

const TOP_TOOLS = 3

function ServerName({ server }: { server: UsageServer }) {
  const top = server.tools.slice(0, TOP_TOOLS)
  return (
    <span className="grid gap-0.5">
      <span className="font-medium wrap-anywhere">{server.server}</span>
      <span className="text-muted-foreground wrap-anywhere">
        {top.map((tool) => `${tool.name} ${countLabel(tool.calls)}`).join(', ')}
        {server.tools.length > TOP_TOOLS && `, ${String(server.tools.length - TOP_TOOLS)} more`}
      </span>
    </span>
  )
}

const serverColumns: UsageColumn<UsageServer>[] = [
  { key: 'server', label: 'Server', value: (row) => row.server, render: (row) => <ServerName server={row} /> },
  { key: 'calls', label: 'Calls', value: (row) => row.calls, render: (row) => countLabel(row.calls) },
  {
    key: 'errors',
    label: 'Errors',
    value: (row) => share(row.errors, row.calls),
    render: (row) => shareLabel(row.errors, row.calls),
  },
  {
    key: 'asks',
    label: 'Asked',
    value: (row) => share(row.asks, row.calls),
    render: (row) => shareLabel(row.asks, row.calls),
    wide: true,
  },
  { key: 'agents', label: 'Agents', value: (row) => row.agents, wide: true },
]

/** MCP servers by calls, each with its busiest tools, error rate and the share that needed an ask. */
export function ServersCard({ servers }: { servers: readonly UsageServer[] }) {
  return (
    <SettingsCard title="MCP servers">
      {servers.length === 0 ? (
        <Empty text="No MCP calls in this range." />
      ) : (
        <UsageTable
          label="MCP servers"
          rows={servers}
          columns={serverColumns}
          rowKey={(row) => row.server}
          bar={(row) => row.calls}
          sortBy="calls"
        />
      )}
    </SettingsCard>
  )
}

const askColumns: UsageColumn<UsageRow>[] = [
  nameColumn,
  { key: 'asks', label: 'Asks', value: (row) => row.asks, render: (row) => countLabel(row.asks) },
  { key: 'denied', label: 'Denied', value: (row) => row.asks_denied, render: (row) => countLabel(row.asks_denied) },
  {
    key: 'share',
    label: 'Of calls',
    value: (row) => share(row.asks, row.calls),
    render: (row) => shareLabel(row.asks, row.calls),
    wide: true,
  },
]

/** The tools that raise the permission asks the user answers, the most asks first. */
export function AsksCard({ rows }: { rows: readonly UsageRow[] }) {
  return (
    <SettingsCard title="Permission load">
      {rows.length === 0 ? (
        <Empty text="No permission asks answered in this range." />
      ) : (
        <>
          <p className="px-3 pt-2 text-muted-foreground">
            The tools whose asks you answered. An Allow rule for the top one saves the most asks.
          </p>
          <UsageTable
            label="Permission load"
            rows={rows}
            columns={askColumns}
            rowKey={(row) => `${row.kind}:${row.name}`}
            bar={(row) => row.asks}
            sortBy="asks"
          />
        </>
      )}
    </SettingsCard>
  )
}
