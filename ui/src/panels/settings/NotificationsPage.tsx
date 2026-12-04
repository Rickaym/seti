import type { NotificationStatus } from '@seti/shared'
import { BellRing, Layers, Send, Volume2 } from 'lucide-react'
import { useState } from 'react'
import { errorText } from '@/api'
import { ToggleButton } from '@/components/ToggleButton'
import { Button } from '@/components/ui/button'
import { useNotifications } from '@/hooks/useNotifications'
import { useWorkspaceOnly } from '@/hooks/useNotifyScope'
import { deviceId } from '@/lib/device'
import { setWorkspaceOnly } from '@/lib/notify-scope'
import { playSound, setSoundOn, soundOn } from '@/lib/notify-sound'
import { pushBlocker, type PushBlocker } from '@/lib/push'
import { toast } from '@/lib/toast'
import { AwayCard } from './AwayCard'
import { InstallHint } from './InstallHint'
import { PushDevicesCard } from './PushDevicesCard'
import { TiersCard } from './TiersCard'
import { SettingRow, SettingsBody, SettingsCard, SettingsHeader } from './layout'
import { usePushToggle } from './push-actions'

const BLOCKED: Record<PushBlocker, string> = {
  unsupported: 'This browser cannot take push notifications.',
  'ios-browser': 'On iPhone and iPad, only Seti on the Home Screen gets push.',
  denied: "Notifications are blocked for Seti here. Allow them in the browser's site settings, then reload.",
}

function pushDescription(status: NotificationStatus | undefined, subscribed: boolean): string {
  const blocker = pushBlocker()
  if (blocker !== null) {
    return BLOCKED[blocker]
  }
  if (status?.public_key === null) {
    return 'Seti cannot send push notifications without its secret key.'
  }
  return subscribed
    ? 'On: this device hears about agents while Seti is closed or in the background.'
    : 'Off: turn it on to hear about agents while Seti is closed or in the background.'
}

function PushRow({ status, subscribed }: { status: NotificationStatus | undefined; subscribed: boolean }) {
  const { busy, key, toggle, test } = usePushToggle(status)
  return (
    <SettingRow label="Push notifications" stack description={pushDescription(status, subscribed)}>
      <ToggleButton
        pressed={subscribed}
        disabled={busy || pushBlocker() !== null || key === null}
        onPressedChange={(on) => void toggle(on)}
        icon={BellRing}
        label="Push"
        hint={subscribed ? 'Stop push notifications on this device' : 'Get push notifications on this device'}
      />
      <Button variant="outline" size="sm" disabled={busy || !subscribed} onClick={() => void test(deviceId())}>
        <Send />
        Test push
      </Button>
    </SettingRow>
  )
}

/** Each browser and app subscribes for itself, so a device without push says so first. */
function PushPrompt({ status }: { status: NotificationStatus }) {
  const { busy, toggle } = usePushToggle(status)
  return (
    <SettingsCard title="Push is off on this device">
      <SettingRow
        label="Turn on push here"
        stack
        description="This browser gets no push notifications, so agents that need you stay silent while Seti is closed. Every browser and the Android app turn push on for themselves."
      >
        <Button size="sm" disabled={busy} onClick={() => void toggle(true)}>
          <BellRing />
          Turn on
        </Button>
      </SettingRow>
    </SettingsCard>
  )
}

function SoundRow() {
  const [on, setOn] = useState(soundOn)
  return (
    <SettingRow
      label="Sound"
      description="A short chime while Seti is open: one for a finished turn, another for an agent that needs you. Kept per browser."
    >
      <ToggleButton
        pressed={on}
        onPressedChange={(next) => {
          setSoundOn(next)
          setOn(next)
          if (next) {
            playSound('finished')
          }
        }}
        icon={Volume2}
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
      toast.error(errorText(e), { duration: Infinity })
    } finally {
      setBusy(false)
    }
  }
  return (
    <SettingRow
      label="Active workspace only"
      description={
        on
          ? 'On: push, toasts and chimes on this device are about agents in the workspace it has open. The workspace switcher counts agents that need you in the others.'
          : 'Off: this device hears about agents in every workspace.'
      }
    >
      <ToggleButton
        pressed={on}
        disabled={busy}
        onPressedChange={(next) => void change(next)}
        icon={Layers}
        label="Workspace only"
        hint="Notify this device only about agents in the workspace it has open"
      />
    </SettingRow>
  )
}

/** Push can be had here but this device has none, so the page asks for it first. */
const offerPush = (status: NotificationStatus | undefined, subscribed: boolean) =>
  typeof status?.public_key === 'string' && !subscribed && pushBlocker() === null

export function NotificationsPage() {
  const { status, settings, subscribed } = useNotifications()
  return (
    <SettingsBody
      narrow
      header={
        <SettingsHeader
          title="Notifications"
          description="Hear what needs you, without watching the page, and a brief when you come back."
        />
      }
    >
      <div className="space-y-4">
        {pushBlocker() === 'ios-browser' && <InstallHint />}
        {offerPush(status, subscribed) && status !== undefined && <PushPrompt status={status} />}
        <SettingsCard title="This device">
          <PushRow status={status} subscribed={subscribed} />
          <SoundRow />
          <WorkspaceOnlyRow />
        </SettingsCard>
        <AwayCard />
        <TiersCard settings={settings} />
        {status !== undefined && <PushDevicesCard status={status} />}
      </div>
    </SettingsBody>
  )
}
