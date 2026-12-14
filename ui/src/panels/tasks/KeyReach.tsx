import type { ExistingConnection, KeyChange } from '@seti/shared'
import { Users } from 'lucide-react'

const LINE = 'rounded-md bg-muted px-1.5 py-1 font-mono text-meta break-all whitespace-pre-wrap'

function othersLine(others: number, name: string): string {
  if (others === 0) {
    return `No other agent uses ${name}`
  }
  const agents = others === 1 ? '1 other agent uses' : `${String(others)} other agents use`
  return `${agents} ${name}; they get this reach too`
}

/**
 * What sending a key the agent has to more hosts changes: the hosts it adds, where the key goes
 * now, and the other agents that use the same connection.
 */
export function KeyReach({ change, existing }: { change: KeyChange; existing: ExistingConnection | null }) {
  if (existing === null) {
    return <p className="text-warning-text">No connection holds {change.env} now; Deny this request</p>
  }
  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-col gap-0.5">
        {change.hosts.map((host) => (
          <code key={host} className={LINE}>
            + {host}
          </code>
        ))}
        {change.body === true && <code className={LINE}>+ request bodies too</code>}
        <span className="text-meta text-muted-foreground">Hosts the proxy sends {existing.name} to</span>
      </div>
      <p className="text-meta break-all text-muted-foreground">Sent now to {existing.hosts.join(', ')}</p>
      <p className="flex items-center gap-1 text-muted-foreground">
        <Users className="size-3.5 shrink-0" aria-hidden />
        {othersLine(existing.others ?? 0, existing.name)}
      </p>
    </div>
  )
}
