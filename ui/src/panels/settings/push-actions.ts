import type { NotificationStatus, PushAnswer, TestNotificationResult } from '@seti/shared'
import { useState } from 'react'
import { apiPost, errorText } from '@/api'
import { refreshNotifications } from '@/hooks/useNotifications'
import { disablePush, enablePush } from '@/lib/push'
import { toast } from '@/lib/toast'

function tell(answer: PushAnswer): void {
  if (answer.delivered) {
    toast.success(`Test sent to ${answer.label}`, { description: `${answer.reason}.` })
  } else {
    toast.error(`Test to ${answer.label} failed`, { description: `${answer.reason}.` })
  }
}

/** Sends a test push to one device and says what its push service answered. */
export async function sendTestPush(deviceId: string): Promise<void> {
  try {
    const result = await apiPost<TestNotificationResult>('/notifications/test', { device_id: deviceId })
    result.answers.forEach(tell)
  } catch (e) {
    toast.error(errorText(e))
  } finally {
    refreshNotifications()
  }
}

/** Turns push on or off for this device, saying how it went. */
export function usePushToggle(status: NotificationStatus | undefined) {
  const [busy, setBusy] = useState(false)
  const key = status?.public_key ?? null
  const toggle = async (on: boolean) => {
    setBusy(true)
    try {
      if (on && key !== null) {
        await enablePush(key)
        toast.success('Push on for this device', { phoneQuiet: true })
      } else {
        await disablePush()
        toast.success('Push off for this device', { phoneQuiet: true })
      }
    } catch (e) {
      toast.error(errorText(e))
    } finally {
      setBusy(false)
      refreshNotifications()
    }
  }
  const test = async (deviceId: string) => {
    setBusy(true)
    try {
      await sendTestPush(deviceId)
    } finally {
      setBusy(false)
    }
  }
  return { busy, key, toggle, test }
}
