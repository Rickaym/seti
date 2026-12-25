import type { NotificationStatus, PushAnswer, TestNotificationResult } from '@seti/shared'
import { useEffect, useState } from 'react'
import { apiPost, errorText } from '@/api'
import { androidNotificationPermission } from '@/components/ea/hold-call'
import { refreshNotifications } from '@/hooks/useNotifications'
import { disablePush, enablePush, inspectPush, type LocalPush } from '@/lib/push'
import { toast } from '@/lib/toast'

function tell(answer: PushAnswer): void {
  if (answer.delivered) {
    toast.success(`Test sent to ${answer.label}`, {
      description: `${answer.reason}. Check the device for the notification.`,
    })
  } else {
    toast.error(`Test to ${answer.label} failed`, { description: `${answer.reason}.` })
  }
}

/** Sends a test push to one device and says what its push service answered. */
export async function sendTestPush(deviceId: string, request = false): Promise<void> {
  try {
    const result = await apiPost<TestNotificationResult>('/notifications/test', {
      device_id: deviceId,
      ...(request && { request }),
    })
    if (result.answers.length === 0) {
      toast.error('No eligible device for this test')
    }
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
  const toggle = async (on: boolean, renew = false) => {
    if (on && key === null) {
      return
    }
    setBusy(true)
    try {
      if (on && key !== null) {
        await enablePush(key, renew)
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
      await sendTestPush(deviceId, true)
    } finally {
      setBusy(false)
    }
  }
  return { busy, key, toggle, test }
}

/** Recheck after returning from OS or browser settings and after a subscription changes. */
export function usePushHealth(key: string | null, endpointHash: string | undefined, busy: boolean) {
  const [local, setLocal] = useState<LocalPush | 'checking'>('checking')
  const [android, setAndroid] = useState(androidNotificationPermission)
  const [permission, setPermission] = useState(() =>
    typeof Notification === 'undefined' ? 'unsupported' : Notification.permission,
  )
  useEffect(() => {
    let count = 0
    const inspect = () => {
      const current = ++count
      setPermission(typeof Notification === 'undefined' ? 'unsupported' : Notification.permission)
      setAndroid(androidNotificationPermission())
      void inspectPush(key, endpointHash).then((next) => {
        if (current === count) {
          setLocal(next)
        }
      })
    }
    const resume = () => {
      if (document.visibilityState === 'visible') {
        inspect()
        refreshNotifications()
      }
    }
    inspect()
    window.addEventListener('focus', resume)
    document.addEventListener('visibilitychange', resume)
    return () => {
      count++
      window.removeEventListener('focus', resume)
      document.removeEventListener('visibilitychange', resume)
    }
  }, [key, endpointHash, busy])
  return { local, permission, android }
}
