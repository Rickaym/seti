import type { McpStatus } from '@seti/shared'
import { Badge, type BadgeVariant } from '@/components/ui/badge'

const STATUS_STYLE: Record<McpStatus, { label: string; variant: BadgeVariant }> = {
  connected: { label: 'connected', variant: 'success' },
  'needs-auth': { label: 'needs auth', variant: 'warning' },
  failed: { label: 'failed', variant: 'destructive' },
  pending: { label: 'pending', variant: 'muted' },
  disabled: { label: 'disabled', variant: 'muted' },
}

/** A connection's state as MCP servers word it: connected, needs auth, failed, pending, disabled. */
export function StatusBadge({ status }: { status: McpStatus }) {
  const style = STATUS_STYLE[status]
  return <Badge variant={style.variant}>{style.label}</Badge>
}
