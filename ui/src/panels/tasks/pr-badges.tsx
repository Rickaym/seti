import { unresolvedThreadsText, type CiState } from '@seti/shared'
import { CircleCheck, CircleDot, CircleMinus, CircleX, MessageSquare, type LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { Hint } from '@/components/Hint'
import { Badge, type BadgeVariant } from '@/components/ui/badge'
import { cn } from '@/lib/utils'

type Tone = 'success' | 'failure' | 'warning' | 'muted'

const TONE: Record<Tone, BadgeVariant> = {
  success: 'success',
  failure: 'destructive',
  warning: 'warning',
  muted: 'muted',
}

export function Tag({ tone, children }: { tone: Tone; children: ReactNode }) {
  return <Badge variant={TONE[tone]}>{children}</Badge>
}

const CI: Record<CiState, { tone: Tone; label: string }> = {
  success: { tone: 'success', label: 'CI pass' },
  failure: { tone: 'failure', label: 'CI fail' },
  pending: { tone: 'warning', label: 'CI running' },
  neutral: { tone: 'muted', label: 'CI neutral' },
}

export function CiBadge({ state }: { state: CiState | null }) {
  return state === null ? null : <Tag tone={CI[state].tone}>{CI[state].label}</Tag>
}

/** Unresolved review threads as an icon and count beside the CI state; nothing when none are. */
export function ThreadsBadge({ count, bare = false }: { count: number; bare?: boolean }) {
  const hint = unresolvedThreadsText(count)
  if (hint === null) {
    return null
  }
  const badge = (
    <span
      role="img"
      aria-label={hint}
      className="flex shrink-0 items-center gap-0.5 text-meta font-semibold text-warning-text tabular-nums"
    >
      <MessageSquare className="size-3.5" aria-hidden />
      {count}
    </span>
  )
  return bare ? badge : <Hint text={hint}>{badge}</Hint>
}

const CHECK_ICON: Record<CiState, { icon: LucideIcon; className: string }> = {
  success: { icon: CircleCheck, className: 'text-success' },
  failure: { icon: CircleX, className: 'text-destructive' },
  pending: { icon: CircleDot, className: 'text-warning-text animate-pulse' },
  neutral: { icon: CircleMinus, className: 'text-muted-foreground' },
}

export function CheckIcon({ state }: { state: CiState }) {
  const { icon: Icon, className } = CHECK_ICON[state]
  return <Icon className={cn('size-3.5 shrink-0', className)} aria-label={state} />
}
