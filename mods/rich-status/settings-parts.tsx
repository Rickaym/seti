import type { ModConnectionStatus, ModKit } from '@seti/mod-api'
import type { ReactNode } from 'react'

/** A row's cells in MCP servers' columns: its mark and name, its state, and a quiet line. */
export function RowCells({
  kit,
  icon,
  name,
  status,
  line,
}: {
  kit: ModKit
  icon: ReactNode
  name: string
  status: ModConnectionStatus | null
  line: string | null
}) {
  return (
    <>
      <span className="flex min-w-0 items-center gap-2">
        {icon}
        <span className="truncate text-sm font-medium">{name}</span>
      </span>
      <span>{status !== null && <kit.StatusBadge status={status} />}</span>
      {line === null ? (
        <span />
      ) : (
        <kit.Hint slow text={line}>
          <span className="truncate text-muted-foreground">{line}</span>
        </kit.Hint>
      )}
    </>
  )
}

/** A row with an on/off switch and nothing to unfold, such as the sidebar card. */
export function SwitchRow({
  kit,
  icon,
  name,
  status,
  line,
  on,
  onChange,
  notes,
}: {
  kit: ModKit
  icon: ReactNode
  name: string
  status: ModConnectionStatus | null
  line: string | null
  on: boolean
  onChange: (on: boolean) => void
  notes?: ReactNode
}) {
  return (
    <kit.ListRow
      open={null}
      cells={<RowCells kit={kit} icon={icon} name={name} status={status} line={line} />}
      actions={<kit.Switch aria-label={name} checked={on} onCheckedChange={onChange} />}
      notes={notes}
    />
  )
}
