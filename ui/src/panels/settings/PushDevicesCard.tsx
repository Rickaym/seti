import type { NotificationStatus, PushDevice } from '@seti/shared'
import { Send, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { apiDelete, errorText } from '@/api'
import { CardNote } from '@/components/CardNote'
import { Hint } from '@/components/Hint'
import { RelativeTime } from '@/components/RelativeTime'
import { Button } from '@/components/ui/button'
import { refreshNotifications } from '@/hooks/useNotifications'
import { deviceId } from '@/lib/device'
import { withStepUp } from '@/lib/passkeys'
import { disablePush } from '@/lib/push'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'
import { SettingRow, SettingsCard } from './layout'
import { sendTestPush } from './push-actions'

/** When the provider last accepted a push, when it last failed and why, and when it was open. */
function DeviceLines({ device }: { device: PushDevice }) {
  const failing = device.failing_since !== null
  return (
    <span className="flex flex-col">
      <span>
        {device.delivered_at === null ? (
          'No push accepted yet'
        ) : (
          <>
            Last push accepted by provider <RelativeTime iso={device.delivered_at} />
          </>
        )}
      </span>
      {device.failed_at !== null && device.last_error !== null && (
        <span className={cn(failing && 'text-warning-text')} data-testid="push-device-error">
          {failing ? 'Failing' : 'Last failed'} <RelativeTime iso={device.failed_at} />: {device.last_error}
        </span>
      )}
      <span>
        {device.seen_at === null ? (
          'Not seen open lately'
        ) : (
          <>
            Seti last open there <RelativeTime iso={device.seen_at} />
          </>
        )}
      </span>
    </span>
  )
}

function DeviceRow({ device, own }: { device: PushDevice; own: boolean }) {
  const [busy, setBusy] = useState(false)
  const run = async (action: () => Promise<void>) => {
    setBusy(true)
    try {
      await action()
    } finally {
      setBusy(false)
    }
  }
  const remove = async () => {
    try {
      await (own ? disablePush() : withStepUp(async () => apiDelete(`/notifications/devices/${device.device_id}`)))
    } catch (e) {
      toast.error(errorText(e))
    } finally {
      refreshNotifications()
    }
  }
  return (
    <SettingRow
      label={own ? `${device.label} (this device)` : device.label}
      stack
      description={<DeviceLines device={device} />}
    >
      <Hint text="Send a test push and show what the push service answers">
        <Button
          variant="outline"
          size="sm"
          disabled={busy}
          aria-label={`Test ${device.label}`}
          onClick={() => void run(async () => sendTestPush(device.device_id))}
        >
          <Send />
          Test
        </Button>
      </Hint>
      <Button
        variant="outline"
        size="sm"
        disabled={busy}
        aria-label={`Remove ${device.label}`}
        onClick={() => void run(remove)}
      >
        <Trash2 />
        Remove
      </Button>
    </SettingRow>
  )
}

export function PushDevicesCard({ status }: { status: NotificationStatus }) {
  const own = deviceId()
  return (
    <SettingsCard fold title="Push devices">
      {status.devices.length === 0 && <CardNote>No device gets push yet.</CardNote>}
      {status.devices.map((device) => (
        <DeviceRow key={device.device_id} device={device} own={device.device_id === own} />
      ))}
    </SettingsCard>
  )
}
