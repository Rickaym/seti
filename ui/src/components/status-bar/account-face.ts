import type { AccountHealthState } from '@seti/shared'
import { KeyRound, UserRound, UserRoundX, type LucideIcon } from 'lucide-react'
import type { Level } from '@/components/account/format'
import type { StatusTone } from '@/components/status-bar/tone'
import { openSettingsCard } from '@/lib/route'

export const ACCOUNT_ICON: Record<AccountHealthState, LucideIcon> = {
  ok: UserRound,
  api_key: KeyRound,
  logged_out: UserRoundX,
  error: UserRoundX,
}

export function accountTone(state: AccountHealthState): StatusTone {
  switch (state) {
    case 'logged_out':
    case 'error':
      return 'danger'
    case 'api_key':
      return 'warning'
    case 'ok':
      return 'default'
  }
}

export const USAGE_FILL: Record<Level, string> = {
  normal: 'bg-foreground/60',
  warning: 'bg-warning-fill',
  danger: 'bg-destructive',
}

/** The Status line's word for an account that needs a look; its meters speak when it is fine. */
export const BADGE_WORDS: Record<AccountHealthState, string | null> = {
  ok: null,
  api_key: 'API key',
  logged_out: 'Logged out',
  error: 'Login error',
}

export const openAccountSettings = () => {
  openSettingsCard('runtimes', 'claude')
}
