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
import { SettingSwitch } from '@/components/SettingSwitch'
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
  { tier: 'urgent', label: 'Urgent', icon: Siren, holds: 'Requests and urgent CI events', surfaces: URGENT_SURFACES },
  {
    tier: 'active',
    label: 'Active',
    icon: CircleAlert,
    holds: 'Reminders and alerts',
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
    hint: 'Push while you are away, a toast while Seti has focus',
  },
  toast: {
    label: 'Toast',
    icon: MessageSquare,
    hint: 'A toast while Seti has focus. Otherwise, a brief or an urgent push.',
  },
  brief: { label: 'Brief', icon: Newspaper, hint: 'Only the brief when you come back' },
  off: { label: 'Off', icon: BellOff, hint: 'Keep this in the EA inbox.' },
}

const AWAY_MINUTES = AWAY_MS / 60_000

async function save(change: Partial<NotificationSettings>) {
  try {
    await apiPut<NotificationStatus>('/notifications/settings', change)
  } catch (e) {
    toast.error(errorText(e))
  } finally {
    refreshNotifications()
  }
}

function SurfaceSelect({ row, value }: { row: TierRow; value: TierSurface }) {
  return (
    <Select value={value} onValueChange={(surface) => void save({ [row.tier]: surface })}>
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

const FINISHED = {
  silent: 'Keep closing lines in agent history without banners or sounds.',
  brief: 'Include completed turns in the brief when you return.',
  notify: 'Notify for each completed turn you started, including push when away.',
}

/** Where each attention tier reaches the user; one select per tier. */
export function TiersCard({ settings }: { settings: NotificationSettings }) {
  return (
    <SettingsCard title="Tiers">
      <SettingRow label="Finished" description={FINISHED[settings.finished ?? 'silent']}>
        <Select
          value={settings.finished ?? 'silent'}
          onValueChange={(finished) => {
            if (finished === 'silent' || finished === 'brief' || finished === 'notify') {
              void save({ finished })
            }
          }}
        >
          <SelectTrigger aria-label="Finished" size="sm" className="w-28">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="silent">
              <BellOff />
              Silent
            </SelectItem>
            <SelectItem value="brief">
              <Newspaper />
              Brief
            </SelectItem>
            <SelectItem value="notify">
              <BellRing />
              Notify
            </SelectItem>
          </SelectContent>
        </Select>
      </SettingRow>
      <SettingRow
        label="Failures"
        description="Get notified when a turn fails or is interrupted. You can always review these in Needs you."
      >
        <SettingSwitch
          label="Failures"
          checked={settings.failures !== false}
          hint="Notify on failures"
          onCheckedChange={(failures) => void save({ failures })}
        />
      </SettingRow>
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
        {`These settings apply to every device. Requests stay urgent. After ${String(AWAY_MINUTES)} minutes with no Seti page in focus and no call, a brief waits for your return. Mute one agent in its settings, under General.`}
      </CardNote>
    </SettingsCard>
  )
}
