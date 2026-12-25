import type { NotificationStatus } from '@seti/shared'
import { RefreshCw, Send } from 'lucide-react'
import { useState } from 'react'
import { errorText } from '@/api'
import { RelativeTime } from '@/components/RelativeTime'
import { SettingSwitch } from '@/components/SettingSwitch'
import { Button } from '@/components/ui/button'
import { useNotifications } from '@/hooks/useNotifications'
import { useWorkspaceOnly } from '@/hooks/useNotifyScope'
import { deviceId } from '@/lib/device'
import { setRequestPreference, setWorkspaceOnly, useStoredScope } from '@/lib/notify-scope'
import { playSound, setSoundOn, soundOn } from '@/lib/notify-sound'
import { pushBlocker, type PushBlocker } from '@/lib/push'
import { toast } from '@/lib/toast'
import { AwayCard } from './AwayCard'
import { InstallHint } from './InstallHint'
import { PushDevicesCard } from './PushDevicesCard'
import { TiersCard } from './TiersCard'
import { SettingRow, SettingsBody, SettingsCard, SettingsHeader } from './layout'
import { usePushHealth, usePushToggle } from './push-actions'

const BLOCKED: Record<PushBlocker, string> = {
  unsupported: 'This browser cannot take push notifications.',
  'ios-browser': 'On iPhone and iPad, only Seti on the Home Screen gets push.',
  denied: "Notifications are blocked for Seti here. Allow notifications in this browser's site settings.",
}

function useDevicePush(status: NotificationStatus | undefined) {
  const { busy, key, toggle, test } = usePushToggle(status)
  const device = status?.devices.find((entry) => entry.device_id === deviceId())
  const { local, permission, android } = usePushHealth(key, device?.endpoint_hash, busy)
  const blocker = pushBlocker()
  const registered = device !== undefined
  const failing = device !== undefined && device.failing_since !== null
  const repair = registered && (local !== 'active' || permission !== 'granted' || failing)
  const blocked = android === false || blocker !== null || key === null
  const requests = useStoredScope()?.requests ?? true

  return {
    busy,
    key,
    toggle,
    test,
    device,
    local,
    permission,
    android,
    blocker,
    registered,
    failing,
    repair,
    blocked,
    requests,
  }
}

function PushDescription({
  health,
  error,
  loading,
}: {
  health: ReturnType<typeof useDevicePush>
  error: string | null
  loading: boolean
}) {
  const { android, blocker, local, permission, key, repair, registered, device, failing, requests } = health
  const registration = registered ? 'registered' : 'unregistered'
  const issue = () => {
    if (android === false) {
      return 'Allow notifications in Android Settings under Apps, Seti, Notifications. Reopen Seti from the app icon.'
    }
    if (blocker !== null) {
      return BLOCKED[blocker]
    }
    if (error !== null) {
      return error
    }
    if (loading || local === 'checking') {
      return 'Checking this device...'
    }
    if (key === null) {
      return 'Seti needs a push key before it can send notifications.'
    }
    if (repair) {
      return failing
        ? (device?.last_error ?? 'The push service refused the last notification.')
        : 'Repair push to reconnect this browser to Seti.'
    }
    if (!registered) {
      return 'Enable push here to hear from agents when Seti is closed.'
    }
    return requests
      ? 'Open a test notification to verify that this device displays it.'
      : 'Enable request notifications to send a test request.'
  }
  return (
    <div className="space-y-1">
      <p>{issue()}</p>
      <p>
        {android !== null && <>Android {android ? 'allowed' : 'blocked'} / </>}
        Browser {permission === 'default' ? 'permission pending' : permission} / Subscription {local} / Seti{' '}
        {loading ? 'unknown' : registration}
      </p>
      {device !== undefined && (
        <p>
          {device.delivered_at === null ? (
            'No push accepted yet.'
          ) : (
            <>
              Last push accepted by provider <RelativeTime iso={device.delivered_at} />
            </>
          )}
        </p>
      )}
    </div>
  )
}

function PushRow({ status, error }: { status: NotificationStatus | undefined; error: string | null }) {
  const health = useDevicePush(status)
  const { busy, toggle, test, registered, blocked, repair, local, failing, permission, requests } = health
  return (
    <SettingRow
      label="Push notifications"
      stack
      description={<PushDescription health={health} error={error} loading={status === undefined} />}
    >
      <SettingSwitch
        checked={registered}
        disabled={busy || (!registered && blocked)}
        onCheckedChange={(on) => void toggle(on)}
        label="Push"
        hint={registered ? 'Stop push notifications on this device' : 'Enable push notifications on this device'}
      />
      {repair && !blocked && local !== 'checking' && (
        <Button size="sm" disabled={busy} onClick={() => void toggle(true, failing)}>
          <RefreshCw />
          Repair
        </Button>
      )}
      {registered && (
        <Button
          variant="outline"
          size="sm"
          disabled={busy || blocked || local !== 'active' || permission !== 'granted' || !requests}
          onClick={() => void test(deviceId())}
        >
          <Send />
          Test request
        </Button>
      )}
    </SettingRow>
  )
}

function RequestRows() {
  const scope = useStoredScope()
  const [busy, setBusy] = useState(false)
  const enabled = scope?.requests ?? true
  const settings = [
    {
      field: 'requests',
      label: 'Request notifications',
      checked: enabled,
      description: enabled
        ? 'Pending decisions can reach this device. Muted agents and requests already seen stay quiet.'
        : 'Requests stay in Seti without a push to this device.',
    },
    {
      field: 'private_requests',
      label: 'Hide agent names',
      checked: scope?.private_requests ?? true,
      description: 'Keep agent names off request notifications, including on the lock screen.',
    },
    {
      field: 'all_requests',
      label: 'Requests across workspaces',
      checked: scope?.all_requests ?? false,
      description: 'Let requests from any workspace reach this device while routine updates stay in the active one.',
    },
  ] as const
  const update = async (field: (typeof settings)[number]['field'], next: boolean) => {
    setBusy(true)
    try {
      await setRequestPreference({ [field]: next })
    } catch (e) {
      toast.error(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      {settings.map(({ field, label, checked, description }) => {
        if (field !== 'requests' && (!enabled || (field === 'all_requests' && scope?.workspace_only === false))) {
          return null
        }
        return (
          <SettingRow key={field} label={label} description={description}>
            <SettingSwitch
              checked={checked}
              disabled={busy || scope === null}
              onCheckedChange={(next) => void update(field, next)}
              label={label}
              hint={description}
            />
          </SettingRow>
        )
      })}
    </>
  )
}

function SoundRow() {
  const [on, setOn] = useState(soundOn)
  return (
    <SettingRow
      label="Sound"
      description="Play a chime in this browser when an agent needs you. Finished turns chime only with Notify."
    >
      <SettingSwitch
        checked={on}
        onCheckedChange={(next) => {
          setSoundOn(next)
          setOn(next)
          if (next) {
            playSound('needs_you')
          }
        }}
        label="Sound"
        hint={on ? 'Stay quiet' : 'Play a chime'}
      />
    </SettingRow>
  )
}

function WorkspaceOnlyRow() {
  const on = useWorkspaceOnly()
  const [busy, setBusy] = useState(false)
  const change = async (next: boolean) => {
    setBusy(true)
    try {
      await setWorkspaceOnly(next)
    } catch (e) {
      toast.error(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <SettingRow
      label="Active workspace only"
      description={
        on
          ? 'Keep routine notifications in the workspace open on this device.'
          : 'This device hears about agents in every workspace.'
      }
    >
      <SettingSwitch
        checked={on}
        disabled={busy}
        onCheckedChange={(next) => void change(next)}
        label="Workspace only"
        hint="Notify this device only about agents in the workspace it has open"
      />
    </SettingRow>
  )
}

export function NotificationsPage() {
  const { status, settings, error } = useNotifications()
  return (
    <SettingsBody
      narrow
      header={<SettingsHeader title="Notifications" description="Choose what needs your attention on this device." />}
    >
      <div className="space-y-4">
        {pushBlocker() === 'ios-browser' && <InstallHint />}
        <SettingsCard title="This device">
          <PushRow status={status} error={error} />
          <WorkspaceOnlyRow />
          <RequestRows />
          <SoundRow />
        </SettingsCard>
        <AwayCard />
        <TiersCard settings={settings} />
        {status !== undefined && <PushDevicesCard status={status} />}
      </div>
    </SettingsBody>
  )
}
