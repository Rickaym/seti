import {
  AWAY_MS,
  TIER_SURFACES,
  URGENT_SURFACES,
  type AttentionTier,
  type NotificationSettings,
  type NotificationStatus,
  type TierSurface,
} from '@seti/shared'
import {
  Archive,
  BellOff,
  BellRing,
  CircleAlert,
  CircleCheck,
  MessageSquare,
  Newspaper,
  Siren,
  type LucideIcon,
} from 'lucide-react'
import { apiPut, errorText } from '@/api'
import { CardNote } from '@/components/CardNote'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { refreshNotifications } from '@/hooks/useNotifications'
import { toast } from '@/lib/toast'
import { SettingRow, SettingsCard } from './layout'

interface TierRow {
  tier: AttentionTier
  label: string
  icon: LucideIcon
  holds: string
  surfaces: readonly TierSurface[]
}

const TIERS: readonly TierRow[] = [
  { tier: 'urgent', label: 'Urgent', icon: Siren, holds: 'Needs you, failed turns and CI', surfaces: URGENT_SURFACES },
  {
    tier: 'active',
    label: 'Active',
    icon: CircleAlert,
    holds: 'Your finished turns, reminders, alerts',
    surfaces: TIER_SURFACES,
  },
  {
    tier: 'digest',
    label: 'Digest',
    icon: CircleCheck,
    holds: "Watched agents' routine news",
    surfaces: TIER_SURFACES,
  },
  { tier: 'passive', label: 'Passive', icon: Archive, holds: 'What only the EA needs', surfaces: TIER_SURFACES },
]

const SURFACES: Record<TierSurface, { label: string; icon: LucideIcon; hint: string }> = {
  push: {
    label: 'Push',
    icon: BellRing,
    hint: 'A phone push while you are away, a toast while Seti has focus',
  },
  toast: {
    label: 'Toast',
    icon: MessageSquare,
    hint: 'A toast while Seti has focus; otherwise the brief, or a push when urgent',
  },
  brief: { label: 'Brief', icon: Newspaper, hint: 'Only the brief when you come back' },
  off: { label: 'Off', icon: BellOff, hint: 'The EA knows; nothing shows' },
}

const AWAY_MINUTES = AWAY_MS / 60_000

function SurfaceSelect({ row, value }: { row: TierRow; value: TierSurface }) {
  const change = async (surface: string) => {
    try {
      await apiPut<NotificationStatus>('/notifications/settings', { [row.tier]: surface })
    } catch (e) {
      toast.error(errorText(e))
    } finally {
      refreshNotifications()
    }
  }
  return (
    <Select value={value} onValueChange={(surface) => void change(surface)}>
      <SelectTrigger aria-label={`${row.label} tier`} size="sm" className="w-28">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {row.surfaces.map((surface) => {
          const { label, icon: Icon } = SURFACES[surface]
          return (
            <SelectItem key={surface} value={surface}>
              <Icon />
              {label}
            </SelectItem>
          )
        })}
      </SelectContent>
    </Select>
  )
}

/** Where each attention tier reaches the user; one select per tier. */
export function TiersCard({ settings }: { settings: NotificationSettings }) {
  return (
    <SettingsCard title="Tiers">
      {TIERS.map((row) => (
        <SettingRow
          key={row.tier}
          label={row.label}
          description={
            <>
              <span className="inline-flex items-center gap-1.5">
                <row.icon className="size-3.5 shrink-0" aria-hidden />
                {row.holds}
              </span>
              <span className="block">{SURFACES[settings[row.tier]].hint}</span>
            </>
          }
        >
          <SurfaceSelect row={row} value={settings[row.tier]} />
        </SettingRow>
      ))}
      <CardNote>
        {`For every device; needs-you is always urgent. After ${String(AWAY_MINUTES)} minutes with no Seti page in focus and no call, a brief waits for your return. Mute one agent in its settings, under General.`}
      </CardNote>
    </SettingsCard>
  )
}
